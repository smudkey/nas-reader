"""Conservative, offline classification for new books on fnOS and desktop."""
import json
import re
from pathlib import Path
import unicodedata
from functools import lru_cache

from .topics import DEFAULTS, ACTIVE, names
from .storage import now

# Only score topics that exist in the user's library. A custom topic can also
# match its own literal name even if it is absent from the vocabulary.
VOCAB = {
    DEFAULTS[0]: "投资 理财 基金 股票 证券 债券 金融 资产配置 现金流 财务自由 财报 经济学 指数基金 巴菲特 估值 复利 finance investing stocks",
    DEFAULTS[1]: "人工智能 编程 程序设计 程序员 算法 数据结构 机器学习 深度学习 神经网络 大模型 智能体 数据库 软件开发 计算机 python java javascript ai llm sql coding programming",
    DEFAULTS[2]: "商业 企业管理 经营管理 管理学 工商管理 领导力 创业 市场营销 营销 战略管理 商业模式 团队管理 组织行为 品牌管理 business management marketing",
    DEFAULTS[3]: "心理 认知 思维 思考 逻辑 决策 情绪 行为科学 潜意识 记忆力 psychology cognition",
    DEFAULTS[4]: "医学 健康 临床 急救 营养 疾病 睡眠 医疗 预防医学 养生 诊断 治疗 medicine health",
    DEFAULTS[5]: "科普 自然科学 科学史 物理 化学 数学 宇宙 天文 生物学 地球科学 量子 力学 自然史 science physics astronomy",
    "历史人文": "历史 人文 世界史 中国史 古代史 近代史 考古 王朝 history",
    "文学小说": "文学 小说 散文 诗歌 随笔 诗集 短篇 长篇 fiction literature",
    "艺术设计": "艺术 设计 美术 绘画 素描 色彩 版式 平面设计 design",
    "旅行摄影": "摄影 旅行 旅游 游记 旅程 相机 镜头 构图 曝光 photography travel",
    "教育学习": "教育 教学 育儿 学习方法 教材 家庭教育 education",
    "自然生态": "自然生态 植物学 动物学 博物学 生态学 鸟类",
    "哲学": "哲学 形而上学 伦理学 哲学史 philosophy",
    "音乐": "音乐 乐理 作曲 乐器 钢琴 music",
}


def normalize(text):
    return unicodedata.normalize("NFKC", text).casefold()


@lru_cache(maxsize=256)
def matcher(name):
    key = normalize(name).strip()
    words = {key} if len(key) > 1 else set()
    for category, terms in VOCAB.items():
        if key == normalize(category) or key in terms.split():
            words.update(terms.split())
    if not words:
        return None
    pattern = "|".join(r"(?<![a-z0-9])" + re.escape(w) + r"(?![a-z0-9])"
                       if w.isascii() else re.escape(w) for w in sorted(words, key=len, reverse=True))
    return re.compile(pattern)


def evidence(stem, meta, sections):
    # Bound CPU and memory even for very large books. Reuse already parsed text.
    title = normalize(str(meta.get("title", ""))[:512] + " " + stem[:512])
    subject = normalize(meta.get("subject", "")[:1200])
    description = meta.get("description", "")[:1600]
    sample = list(sections[:6])
    if len(sections) > 6:
        sample.extend(sections[i] for i in sorted({max(6, len(sections)*n//4) for n in (1, 2, 3)}))
    excerpts = [description]
    for section in sample:
        text = section["text"]
        excerpts.append(text[:1500])
        if len(text)>3000:
            excerpts.append(text[len(text)//2:len(text)//2+800])
    text = normalize("\n".join(excerpts))
    return title, subject, text


def classify(choices, signals):
    title, subject, text = signals
    ranked = []
    for name in choices:
        pattern = matcher(name)
        if not pattern:
            continue
        key = normalize(name)
        score = 0
        for field in (title, subject):
            match = pattern.search(field)
            if match:
                score += 6 if key in field else 4
        # A stray mention in the text is insufficient; repeated or distinct
        # supporting terms can disambiguate a title or classify an unnamed file.
        terms = pattern.findall(text)
        score += min(5, len(set(terms)) + min(2, len(terms) // 2))
        if score:
            ranked.append((score, name))
    ranked.sort(reverse=True)
    if not ranked or ranked[0][0] < 4 or len(ranked)>1 and ranked[0][0]-ranked[1][0]<2:
        return ""
    return ranked[0][1]


def consider_pdf_text(db, version):
    # Only new, initially unclassified scans are eligible. No OCR is started here.
    pending = db.execute('''SELECT p.title,p.subject,v.book_id FROM pending_topics p
        JOIN versions v ON v.id=p.version_id JOIN books b ON b.id=v.book_id
        WHERE p.version_id=? AND b.topic='' ''', (version,)).fetchone()
    if not pending:
        return
    rows = db.execute('''SELECT substr(text,1,1500) FROM pages
        WHERE version_id=? AND length(trim(text))>0 ORDER BY n LIMIT 6''', (version,)).fetchall()
    text = normalize('\n'.join(row[0] for row in rows))
    topic = classify(names(db), (pending[0], pending[1], text))
    if topic:
        db.execute("UPDATE books SET topic=?, updated=? WHERE id=? AND topic=''", (topic, now(), pending[2]))
    elif len(rows) == 6:
        db.execute('DELETE FROM pending_topics WHERE version_id=?', (version,))


def classify_batch(store, after, library):
    from .discovery import check_library
    # Seek by stable IDs, not page offsets: each write shrinks the pending set.
    batch_size = 32
    candidates = []
    with store.db() as db:
        db.execute('BEGIN')
        check_library(db, library)
        choices = names(db)
        rows = db.execute(f'''SELECT id,title,series,tags,description,updated FROM books
            WHERE topic='' AND id>? AND {ACTIVE} ORDER BY id LIMIT ?''', (after, batch_size+1)).fetchall()
        batch = rows[:batch_size]
        for book in batch:
            versions = db.execute('''SELECT v.id,coalesce(sn.filename,v.path) AS filename,p.subject
                FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id
                LEFT JOIN pending_topics p ON p.version_id=v.id
                WHERE v.book_id=? ORDER BY v.available DESC,v.text_pages DESC,v.id LIMIT 3''',
                (book['id'],)).fetchall()
            stem = ' '.join(Path(v['filename'] or '').stem for v in versions)
            subject = ' '.join([book['series'] or '', *json.loads(book['tags'] or '[]'),
                                *(v['subject'] or '' for v in versions)])
            meta = dict(title=book['title'], subject=subject, description=book['description'] or '')
            excerpts = []
            for v in versions:
                excerpts.extend(db.execute('''SELECT substr(text,1,2300) AS text FROM pages
                    WHERE version_id=? AND length(trim(text))>0 ORDER BY n LIMIT 6''', (v['id'],)))
                if len(excerpts)>=6:
                    break
            candidates.append((book['id'],book['updated'],evidence(stem,meta,excerpts)))
    ranked = [(bid,updated,classify(choices,signals)) for bid,updated,signals in candidates]
    changed = 0
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        check_library(db, library)
        allowed = set(names(db))
        for bid,updated,topic in ranked:
            if topic and topic in allowed:
                changed += db.execute(f'''UPDATE books SET topic=?,updated=?
                    WHERE id=? AND updated IS ? AND topic='' AND {ACTIVE}''',
                    (topic,now(),bid,updated)).rowcount
        remaining = db.execute(f"SELECT count(*) FROM books WHERE topic='' AND {ACTIVE}").fetchone()[0]
    return dict(processed=len(batch),changed=changed,remaining=remaining,
                after=batch[-1]['id'] if len(rows)>batch_size else None)
