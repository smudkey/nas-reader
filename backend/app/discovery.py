"""Library discovery: literal passage search and computed, non-owning shelves."""
import json
import re
import sqlite3
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .catalog import ACTIVE, cards, keyword_filter
from .catalog_metadata import isbn_value
from .storage import uid

PREFIX = 'smart_shelf:'
PAGE_SIZE = 24


def prepare_index(db):
    # Pages are authoritative. No duplicate copy of the book text or blocking
    # rebuild during upgrade. The worker progressively indexes a rowid prefix.
    try:
        db.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS passage_fts USING fts5(
            text, content='pages', content_rowid='rowid', tokenize='trigram', detail=none, columnsize=0)""")
    except sqlite3.OperationalError as exc:
        if 'tokenizer' in str(exc) or 'no such module' in str(exc):
            return False
        raise
    db.execute('CREATE TABLE IF NOT EXISTS passage_cursor (id INTEGER PRIMARY KEY, last INTEGER NOT NULL)')
    db.execute('INSERT OR IGNORE INTO passage_cursor VALUES(1,0)')
    remove = "INSERT INTO passage_fts(passage_fts,rowid,text) VALUES('delete',old.rowid,old.text);"
    add = 'INSERT INTO passage_fts(rowid,text) VALUES(new.rowid,new.text);'
    for event, row, statement in [('INSERT','new',add),('DELETE','old',remove),('UPDATE OF text','old',remove+add)]:
        name = event.split()[0].lower()
        db.execute(f"""CREATE TRIGGER IF NOT EXISTS passage_{name} AFTER {event} ON pages
          WHEN {row}.rowid <= (SELECT last FROM passage_cursor WHERE id=1)
          BEGIN {statement} END""")
    return True


def index_batch(store):
    if not store.search_index:
        return False
    with store.db() as db:
        if not db.execute('SELECT 1 FROM pages WHERE rowid>(SELECT last FROM passage_cursor WHERE id=1) LIMIT 1').fetchone():
            return False
        db.execute('BEGIN IMMEDIATE')
        last=db.execute('SELECT last FROM passage_cursor WHERE id=1').fetchone()[0]
        # A TXT section may be much larger than a scanned page. Limit both
        # row count and text volume per write transaction on slower NAS CPUs.
        rows=[]
        size=0
        for row in db.execute('SELECT rowid,text FROM pages WHERE rowid>? ORDER BY rowid LIMIT 32',(last,)):
            rows.append(row)
            size+=len(row[1] or '')
            if size>=128_000:
                break
        if not rows:
            return False
        db.executemany('INSERT INTO passage_fts(rowid,text) VALUES(?,?)',rows)
        db.execute('UPDATE passage_cursor SET last=? WHERE id=1',(rows[-1][0],))
        return True


class PassageQuery(BaseModel):
    query: str = Field(min_length=1,max_length=120)
    after: int = Field(default=0,ge=0,le=2**63-1)
    library: str | None = None


def check_library(db, library):
    if library is not None and db.execute("SELECT value FROM mobile_state WHERE key='library'").fetchone()[0]!=library:
        raise HTTPException(409,'书库已切换，请刷新后重试。')


def passage_result(row, needle):
    text=row['text']
    match=needle.search(text)
    if not match:
        return None
    before=text[:match.start()]
    line=before.rsplit('\n',1)[-1]
    # JS strings and reader anchors use UTF-16 code units, not Unicode points.
    def units(s):return len(s.encode('utf-16-le'))//2
    return dict(book=row['bid'],title=row['book_title'],author=row['author'],version=row['version_id'],
                format=row['format'],section=row['n'],chapter=(row['title'] or '')[:90],
                paragraph=len(re.findall(r'[^\n]+\n',before)),offset=units(line),length=units(match[0]),
                pre=before[-38:],match=match[0],post=text[match.end():match.end()+64])


def find_passages(store,request):
    term=request.query.strip()
    if not term or any(c in term for c in '\n\r\0'):
        raise HTTPException(422,'请输入一行正文关键词。')
    needle=re.compile(re.escape(term),re.IGNORECASE)
    hits=[]
    with store.db() as db:
        db.execute('BEGIN')
        check_library(db,request.library)
        # Use LIKE only for literal terms. Both wildcards and short Chinese
        # words take the exact-match path, including before indexing completes.
        indexed=store.search_index and len(term)>=3 and '%' not in term and '_' not in term
        last=db.execute('SELECT last FROM passage_cursor WHERE id=1').fetchone()[0] if indexed else 0
        select="""SELECT p.rowid AS rid,p.n,p.title,p.text,p.version_id,v.format,
                   books.id AS bid,books.title AS book_title,books.author
                   FROM pages p JOIN versions v ON p.version_id=v.id
                   JOIN books ON books.id=v.book_id WHERE """+ACTIVE
        ranges=[]
        if request.after<last:
            ranges.append((' AND p.rowid IN (SELECT rowid FROM passage_fts WHERE rowid>? AND text LIKE ?)',
                           (request.after,'%'+term+'%')))
        ranges.append((' AND p.rowid>? AND instr(lower(p.text),lower(?))>0',(max(last,request.after),term)))
        for clause,params in ranges:
            for row in db.execute(select+clause+' ORDER BY p.rowid LIMIT ?',(*params,PAGE_SIZE+1-len(hits))):
                result=passage_result(row,needle)
                if result:hits.append((row['rid'],result))
            if len(hits)>PAGE_SIZE:break
    return {'items':[value for _,value in hits[:PAGE_SIZE]],'next':hits[PAGE_SIZE-1][0] if len(hits)>PAGE_SIZE else None}


class BookQuery(BaseModel):
    query: str = Field(min_length=1, max_length=160)


def search_version(store, vid, query):
    """Match source paragraphs, never a generated screen or a different edition."""
    term = query.strip()
    if not term or any(c in term for c in '\r\n\0'):
        raise HTTPException(422, '请输入一行正文关键词。')
    needle = re.compile(re.escape(term), re.IGNORECASE)
    hits = []
    with store.db() as db:
        db.execute('BEGIN')
        if not db.execute('SELECT 1 FROM versions v JOIN books ON books.id=v.book_id WHERE v.id=? AND '+ACTIVE, (vid,)).fetchone():
            raise HTTPException(404, '版本不存在')
        sql = 'SELECT n,text FROM pages WHERE version_id=?'
        args = [vid]
        # Only prefilter where SQLite and the literal matcher agree on case.
        # Include the unindexed tail in the same ordered snapshot (e.g. new OCR).
        if store.search_index and len(term) >= 3 and not re.search(r'[%_]', term) and term.upper() == term.lower():
            last = db.execute('SELECT last FROM passage_cursor WHERE id=1').fetchone()[0]
            if last:
                sql += ' AND (rowid>? OR rowid IN (SELECT rowid FROM passage_fts WHERE rowid<=? AND text LIKE ?))'
                args.extend([last, last, '%'+term+'%'])
        for section, text in db.execute(sql+' ORDER BY n', args):
            for paragraph, line in enumerate(re.findall(r'[^\n]+', text or '')):
                end = units = 0
                for match in needle.finditer(line):
                    start, stop = match.span()
                    units += len(line[end:start].encode('utf-16-le')) // 2
                    length = len(match[0].encode('utf-16-le')) // 2
                    hits.append(dict(section=section, paragraph=paragraph, offset=units, length=length,
                                     pre=line[max(0,start-28):start], match=match[0], post=line[stop:stop+44]))
                    if len(hits) == 300:
                        return hits
                    end = stop
                    units += length
    return hits


class Rule(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    name:str=Field(min_length=1,max_length=60)
    status:Literal['','to_read','reading','finished']=''
    format:Literal['','pdf','epub','txt','md']=''
    keyword:str=Field(default='',max_length=100)
    topic:str=Field(default='',max_length=32)
    tag:str=Field(default='',max_length=120)
    favorite:bool=False
    annotated:bool=False
    pinned:bool=False
    sort:Literal['recent','progress','title']='recent'


class SmartRequest(BaseModel):
    action:Literal['list','save','delete','match']
    library:str|None=None
    id:str|None=Field(default=None,pattern='^[a-f0-9]{32}$')
    revision:str|None=None
    rule:Rule|None=None
    page:int=Field(default=1,ge=1,le=1000000)


def match_shelf(db,rule,page):
    clauses=[ACTIVE]
    args=[]
    from .topics import filter_topics
    filter_topics(db,clauses,args,rule.topic,rule.tag)
    if rule.status:
        clauses.append('books.status=?')
        args.append(rule.status)
    if rule.format:
        clauses.append("""EXISTS(SELECT 1 FROM versions WHERE book_id=books.id AND
                        (format=? OR (?='md' AND format='markdown')))""")
        args.extend([rule.format,rule.format])
    if rule.favorite:clauses.append('books.favorite=1')
    if rule.annotated:clauses.append('EXISTS(SELECT 1 FROM notes WHERE book_id=books.id)')
    if rule.keyword:
        keyword_filter(db,clauses,args,rule.keyword,isbn_value(rule.keyword))
    order={'title':'title COLLATE NOCASE','recent':'created DESC',
           'progress':"""(SELECT max(updated) FROM versions v JOIN progress p
                      ON p.version_id=v.id WHERE v.book_id=books.id) DESC"""}[rule.sort]
    where=' FROM books WHERE '+' AND '.join(clauses)
    total=db.execute('SELECT count(*)'+where,args).fetchone()[0]
    ids=[row[0] for row in db.execute('SELECT books.id'+where+' ORDER BY '+order+',books.id LIMIT ? OFFSET ?',
                                       (*args,PAGE_SIZE,(page-1)*PAGE_SIZE))]
    return dict(total=total,books=cards(db,ids))


def routes(store):
    router=APIRouter()

    @router.post('/api/versions/{vid}/search')
    def book_search(vid: str, body: BookQuery):
        return search_version(store, vid, body.query)

    @router.post('/api/search/text')
    def search(body:PassageQuery):
        return find_passages(store,body)

    @router.post('/api/smart-shelves')
    def smart(body:SmartRequest):
        writing=body.action in ('save','delete')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE' if writing else 'BEGIN')
            check_library(db,body.library)
            if body.action=='list':
                rules=[]
                for key,value in db.execute("SELECT key,value FROM preferences WHERE key GLOB 'smart_shelf:*'"):
                    try:
                        item=SmartRequest.model_validate({**json.loads(value),'action':'save','id':key[len(PREFIX):]})
                    except (TypeError,ValueError):
                        continue
                    if item.revision and item.rule:
                        rules.append(dict(id=item.id,revision=item.revision,rule=item.rule))
                return {'items':rules}
            if body.action=='match':
                if not body.rule:raise HTTPException(422,'请设置筛选条件。')
                return match_shelf(db,body.rule,body.page)
            sid=body.id or uid()
            key=PREFIX+sid
            if body.id:
                old=db.execute('SELECT value FROM preferences WHERE key=?',(key,)).fetchone()
                if not old or json.loads(old[0])['revision']!=body.revision:
                    raise HTTPException(409,'智能书单已变化，请刷新后重试。')
            if body.action=='delete':
                if not body.id:raise HTTPException(422,'未指定书单。')
                db.execute('DELETE FROM preferences WHERE key=?',(key,))
                return {'ok':True}
            if not body.rule:raise HTTPException(422,'请设置筛选条件。')
            if body.rule.pinned:
                others=db.execute("""SELECT count(*) FROM preferences WHERE key GLOB 'smart_shelf:*'
                    AND key<>? AND json_extract(CASE WHEN json_valid(value) THEN value END,'$.rule.pinned')=1""",(key,)).fetchone()[0]
                if others>=3:
                    raise HTTPException(409,'首页最多固定 3 个智能书单，请先取消其他固定。')
            value={'revision':uid(),'rule':body.rule.model_dump()}
            db.execute('INSERT OR REPLACE INTO preferences VALUES(?,?)',(key,json.dumps(value,ensure_ascii=False)))
            return {'id':sid,**value}
    return router
