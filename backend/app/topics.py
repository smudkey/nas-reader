"""Shared topics, per-reader next-up shelf and reversible metadata suggestions."""
import json
import re
import unicodedata
from typing import Literal

from fastapi import HTTPException, Query
from pydantic import BaseModel, Field

from .storage import now, uid

DEFAULTS = ('投资理财', 'AI 与编程', '商业管理', '思维与心理', '医学健康', '科学通识')
UNSORTED = '待分类'
NAMES = 'catalog:topics'
ICONS = 'catalog:topic-icons'
QUEUE = 'catalog:next'
ACTIVE = 'NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)'


def names(db):
    row = db.execute("SELECT value FROM main.preferences WHERE key=?", (NAMES,)).fetchone()
    saved = json.loads(row[0]) if row else DEFAULTS
    used = [r[0] for r in db.execute("SELECT DISTINCT topic FROM main.books WHERE topic<>'' ORDER BY topic")]
    return list(dict.fromkeys([*saved, *used]))


def topic_icons(db):
    row = db.execute("SELECT value FROM main.preferences WHERE key=?", (ICONS,)).fetchone()
    if not row:
        return {}
    try:
        icons = json.loads(row[0])
    except (TypeError, ValueError):
        return {}
    return icons if isinstance(icons, dict) else {}


def require_topic(db, name):
    if name and name not in names(db):
        raise HTTPException(409, '分类已变化，请刷新书库。')


def tag_key(text):
    key = unicodedata.normalize('NFKC', str(text)).strip().lower()
    return '智能体' if key in ('agent', 'ai agent', 'ai智能体', 'ai 智能体') else key


def filter_topics(db, filters, args, topic, tag):
    if topic:
        filters.append("books.topic=?")
        args.append('' if topic == UNSORTED else topic)
    if tag:
        db.create_function('tag_key', 1, tag_key, deterministic=True)
        filters.append("""EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(books.tags)
            THEN books.tags ELSE '[]' END) WHERE tag_key(value)=?)""")
        args.append(tag_key(tag))


def next_shelf(db):
    row = db.execute("""SELECT id,book_ids FROM shelves WHERE id=(
        SELECT value FROM preferences WHERE key=?)""", (QUEUE,)).fetchone()
    if not row:
        row = db.execute("SELECT id,book_ids FROM shelves WHERE name='下一本' ORDER BY id LIMIT 1").fetchone()
    if not row:
        return None, [], []
    ids = json.loads(row['book_ids'])
    pending = [r[0] for r in db.execute("""SELECT b.id FROM json_each(?) j JOIN books b ON b.id=j.value
        WHERE b.status='to_read' AND NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=b.id)
        ORDER BY j.key LIMIT 5""", (row['book_ids'],))]
    return row['id'], ids, pending


def dashboard(db):
    from .catalog import cards
    counts = dict(db.execute(f"SELECT topic,count(*) FROM main.books AS books WHERE {ACTIVE} GROUP BY topic"))
    sid, _, ids = next_shelf(db)
    icons = topic_icons(db)
    topics = [dict(name=t, count=counts.get(t, 0)) for t in names(db)]
    for item in topics:
        icon = icons.get(item['name'])
        if isinstance(icon, str) and icon:
            item['icon'] = icon
    return dict(topics=topics,
                unsorted=counts.get('', 0), nextShelf=sid, nextBooks=cards(db, ids))


class Queue(BaseModel):
    library: str | None = None
    shelf: str | None = None
    expected: list[str] = Field(max_length=5)
    ids: list[str] = Field(max_length=5)


class Change(BaseModel):
    action: Literal['create','rename','merge','order','icon']
    icon: str | None = Field(default=None, max_length=32, pattern=r'^[a-z-]*$')
    name: str = Field(default='', max_length=32)
    target: str = Field(default='', max_length=32)
    order: list[str] = Field(default_factory=list)


class Assignment(BaseModel):
    id: str
    topic: str = Field(max_length=32)
    tags: list[str] = Field(default_factory=list,max_length=3)


class AutoTopics(BaseModel):
    after: str = Field(default='', max_length=128)
    library: str | None = Field(default=None, max_length=128)


class Batch(BaseModel):
    items: list[Assignment] = Field(min_length=1,max_length=1000)
    only_missing: bool = False


def rename(db, old, target):
    db.execute('UPDATE books SET topic=?,updated=? WHERE topic=?', (target,now(),old))
    # Keep saved rules valid for every owner and invalidate stale editors.
    for table in ('preferences','reader_preferences'):
        for rid,value in db.execute(f"SELECT rowid,value FROM {table} WHERE key GLOB 'smart_shelf:*'").fetchall():
            try:
                entry = json.loads(value)
                if entry['rule'].get('topic') != old:
                    continue
            except (TypeError, KeyError, ValueError, AttributeError):
                continue
            entry['rule']['topic'] = target
            entry['revision'] = uid()
            db.execute(f"UPDATE {table} SET value=? WHERE rowid=?", (json.dumps(entry,ensure_ascii=False),rid))


def add_topics(router, store):
    @router.get('/trial')
    def trial(page: int = Query(1, ge=1)):
        from .catalog import cards
        with store.db() as db:
            db.execute('BEGIN')
            missing = f" FROM books WHERE topic='' AND {ACTIVE}"
            total = db.execute('SELECT count(*)'+missing).fetchone()[0]
            ids = [r[0] for r in db.execute('SELECT id'+missing+' ORDER BY created DESC,id LIMIT 30 OFFSET ?',
                                             ((page-1)*30,))]
            books = cards(db, ids)
            hints = {bid: [] for bid in ids}
            for name, members in db.execute('SELECT name,book_ids FROM shelves'):
                for bid in json.loads(members):
                    if bid in hints:
                        hints[bid].append(name)
            for book in books:
                # Only short chapter names from the existing index; never open files or run OCR.
                chapters = [r[0] for r in db.execute("""SELECT substr(title,1,80) FROM pages
                    WHERE version_id IN (SELECT id FROM versions WHERE book_id=?)
                    AND n<20 AND title<>'' LIMIT 12""", (book['id'],))]
                book['hints'] = hints[book['id']][:8] + chapters
            return dict(total=total,books=books)

    @router.get('/versions/{bid}')
    def candidates(bid: str):
        from .catalog import cards
        def title_key(value):
            return re.sub(r'[\W_]+', '', unicodedata.normalize('NFKC',value or '').casefold())
        with store.db() as db:
            db.execute('BEGIN')
            original=db.execute(f'SELECT title,author,isbn FROM books WHERE id=? AND {ACTIVE}',(bid,)).fetchone()
            if not original:
                raise HTTPException(404,'未找到图书。')
            title,author,isbn=original
            db.create_function('title_key',1,title_key,deterministic=True)
            ids=[r[0] for r in db.execute(f"""SELECT id FROM books WHERE id<>? AND {ACTIVE}
                AND ((isbn<>'' AND isbn=?) OR title_key(title)=?)
                ORDER BY (isbn<>'' AND isbn=?) DESC,(author<>'' AND author=?) DESC,id LIMIT 10""",
                (bid,isbn,title_key(title),isbn,author))]
            return {'books':cards(db,ids)}

    @router.post('/queue')
    def queue(body: Queue):
        from .discovery import check_library
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            check_library(db, body.library)
            sid, ids, pending = next_shelf(db)
            if sid != body.shelf or pending != body.expected:
                raise HTTPException(409, '下一本已变化，请刷新后重试。')
            valid = db.execute(f"""SELECT count(*) FROM books WHERE {ACTIVE} AND status='to_read'
                AND id IN (SELECT value FROM json_each(?))""", (json.dumps(body.ids),)).fetchone()[0]
            if valid != len(body.ids):
                raise HTTPException(409,'请只选择仍在书库的待读图书。')
            # Other shelf entries, including started books, are not removed.
            keep = set(pending + body.ids)
            saved = body.ids + [bid for bid in ids if bid not in keep]
            if sid:
                db.execute("UPDATE shelves SET book_ids=? WHERE id=?", (json.dumps(saved),sid))
            elif saved:
                sid = uid()
                db.execute("INSERT INTO shelves VALUES(?,?,?)",(sid,'下一本',json.dumps(saved)))
            if sid:
                db.execute("INSERT OR REPLACE INTO preferences VALUES(?,?)",(QUEUE,sid))
            return dashboard(db)

    @router.post('/topics')
    def change(body: Change):
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            topics=names(db)
            name,target=body.name.strip(),body.target.strip()
            saved_icons=topic_icons(db)
            icons=saved_icons.copy()
            if body.action=='icon':
                if not name or body.icon is None:
                    raise HTTPException(422,'请选择分类和图标。')
                require_topic(db,name)
                target=name
            elif body.action=='order':
                if sorted(body.order)!=sorted(topics):
                    raise HTTPException(409,'分类列表已变化，请刷新。')
                topics=body.order
            else:
                if not target or target==UNSORTED or target==name:
                    raise HTTPException(422,'请填写有效的分类名称。')
                if body.action=='merge':
                    require_topic(db,target)
                elif any(target.casefold()==t.casefold() for t in topics):
                    raise HTTPException(409,'分类名称已存在。')
                if body.action=='create':
                    topics.append(target)
                else:
                    if name not in topics:
                        raise HTTPException(409,'分类已变化。')
                    rename(db,name,target)
                    previous=icons.pop(name,None)
                    if body.action=='merge':
                        topics.remove(name)
                    else:
                        topics[topics.index(name)]=target
                        if previous:
                            icons[target]=previous
            if body.action in ('create','rename','icon') and body.icon is not None:
                if body.icon:
                    icons[target]=body.icon
                else:
                    icons.pop(target,None)
            if icons!=saved_icons:
                db.execute('INSERT OR REPLACE INTO preferences VALUES(?,?)',(ICONS,json.dumps(icons,ensure_ascii=False)))
            if body.action!='icon':
                db.execute('INSERT OR REPLACE INTO preferences VALUES(?,?)',(NAMES,json.dumps(topics,ensure_ascii=False)))
            return dashboard(db)

    @router.post('/auto-topics')
    def auto_topics(body: AutoTopics):
        from .auto_topic import classify_batch
        return classify_batch(store, body.after, body.library)

    @router.post('/assign')
    def assign(body: Batch):
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            choices=set(names(db))|{''}
            changed=0
            for item in body.items:
                row=db.execute(f'SELECT topic,tags FROM books WHERE id=? AND {ACTIVE}',(item.id,)).fetchone()
                if not row or item.topic not in choices:
                    raise HTTPException(409,'图书或分类已变化，请刷新后再试。')
                if body.only_missing and row['topic']:
                    continue
                tags=json.loads(row['tags'] or '[]')
                for value in item.tags:
                    tag=value.strip()
                    if not tag or len(tag)>120:
                        raise HTTPException(422,'请检查标签长度。')
                    if tag_key(tag) not in map(tag_key,tags):
                        tags.append(tag)
                if len(tags)>100:
                    raise HTTPException(422,'每本书最多 100 个标签。')
                db.execute('UPDATE books SET topic=?,tags=?,updated=? WHERE id=?',
                           (item.topic,json.dumps(tags,ensure_ascii=False),now(),item.id))
                changed+=1
            return {'changed':changed}
