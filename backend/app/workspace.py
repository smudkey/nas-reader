"""Small projections used by the library, notebook and offline browser."""
from typing import Literal
import json
from pydantic import BaseModel, Field

from .storage import unpack


class NotebookQuery(BaseModel):
    library: str | None = None
    view: Literal['books', 'notes', 'review'] = 'books'
    book: str = ''
    note: str = ''
    q: str = Field(default='', max_length=160)
    kind: Literal['all','highlight','annotation','annotated','region','book','bookmark','important'] = 'all'
    page: int = Field(default=1, ge=1, le=1000000)
    size: int = Field(default=24, ge=1, le=100)


def notebook(db, body):
    from .discovery import check_library
    from .catalog import normalize
    check_library(db, body.library)
    db.create_function('norm', 1, normalize)
    where, args = ['1'], []
    for field, value in (('n.book_id',body.book),('n.id',body.note)):
        if value:
            where.append(field+'=?')
            args.append(value)
    if body.kind == 'important':
        where.append('n.important=1')
    elif body.kind == 'annotated':
        where.append("trim(n.note)<>''")
    elif body.kind != 'all':
        where.append('n.kind=?')
        args.append(body.kind)
    if body.q.strip():
        fields = ['n.note','n.quote'] if body.book else ['b.title','b.author','n.note','n.quote']
        where.append('('+' OR '.join('instr(norm('+f+'),?)>0' for f in fields)+')')
        args.extend([normalize(body.q)]*len(fields))
    base = ' FROM notes n JOIN books b ON b.id=n.book_id WHERE '+' AND '.join(where)
    total,books=db.execute('SELECT count(*),count(DISTINCT n.book_id)'+base,args).fetchone()
    offset=(body.page-1)*body.size
    if body.view=='books':
        # Rank IDs only; do not carry quotes, highlights and anchors through the sort.
        sql="""WITH ranked AS (
            SELECT n.id,n.updated,count(*) OVER (PARTITION BY n.book_id) AS amount,
              row_number() OVER (PARTITION BY n.book_id ORDER BY n.updated DESC,n.id) AS seq
            """+base+""")
            SELECT n.book_id,b.title,b.author,r.amount,n.updated,n.kind,
              substr(CASE WHEN trim(n.note)<>'' THEN n.note ELSE n.quote END,1,128) AS excerpt
            FROM ranked r JOIN notes n ON n.id=r.id JOIN books b ON b.id=n.book_id
            WHERE r.seq=1 ORDER BY n.updated DESC,n.book_id LIMIT ? OFFSET ?"""
        rows=[dict(row) for row in db.execute(sql,(*args,body.size,offset))]
    else:
        src="""CASE WHEN EXISTS(SELECT 1 FROM removed_books x WHERE x.book_id=b.id) THEN NULL
            ELSE (SELECT v.id FROM versions v WHERE v.book_id=b.id AND v.available=1
            AND (v.id=n.version_id OR n.version_id IS NULL) ORDER BY v.created DESC LIMIT 1) END"""
        order='random()' if body.view=='review' else 'n.updated DESC,n.id'
        rows=[unpack(row) for row in db.execute('SELECT n.*,b.title,b.author,'+src+' AS readable'+base+
             ' ORDER BY '+order+' LIMIT ? OFFSET ?',(*args,body.size,offset))]
    return dict(items=rows,total=total,books=books)


def add_workspace(router,store):
    @router.post('/notes')
    def browse(body:NotebookQuery):
        with store.db() as db:
            db.execute('BEGIN')
            return notebook(db,body)

    @router.get('/next/{sid}/{bid}')
    def next_book(sid:str,bid:str):
        from .catalog import cards
        with store.db() as db:
            db.execute('BEGIN')
            hit=db.execute("""WITH members AS (
                SELECT b.id,b.status,row_number() OVER (ORDER BY j.key) AS pos
                FROM shelves s,json_each(s.book_ids) j JOIN books b ON j.value=b.id
                WHERE s.id=? AND NOT EXISTS(SELECT 1 FROM removed_books x WHERE x.book_id=b.id))
                SELECT id,pos FROM members WHERE pos>(SELECT pos FROM members WHERE id=?)
                AND status!='finished' AND EXISTS(SELECT 1 FROM versions v WHERE v.book_id=members.id AND v.available=1)
                ORDER BY pos LIMIT 1""",(sid,bid)).fetchone()
            return dict(next=cards(db,[hit[0]])[0],position=hit[1]) if hit else {}

    @router.get('/shelf-summary')
    def shelves():
        from .covers import cover_metadata
        with store.db() as db:
            db.execute('BEGIN')
            items={}
            for row in db.execute("""SELECT s.id,b.id,b.title,b.author,b.status,
                 (SELECT max(p.updated) FROM versions v JOIN progress p ON p.version_id=v.id WHERE v.book_id=b.id)
                 FROM shelves s,json_each(s.book_ids) j JOIN books b ON b.id=j.value
                 WHERE NOT EXISTS(SELECT 1 FROM removed_books x WHERE x.book_id=b.id)
                 ORDER BY s.id,j.key"""):
                sid,bid,title,author,status,stamp=row
                item=items.setdefault(sid,dict(reading=0,finished=0,covers=[],total=0,recent='',updated=''))
                item['total']+=1
                if status in ('reading','finished'):
                    item[status]+=1
                if stamp and stamp>item['updated'] and status=='reading':
                    item.update(updated=stamp,recent=title)
                if len(item['covers'])<4:
                    item['covers'].append(dict(id=bid,title=title,author=author))
            ids=list({book['id'] for item in items.values() for book in item['covers']})
            metadata=cover_metadata(db,' WHERE books.id IN (SELECT value FROM json_each(?))',(json.dumps(ids),)) if ids else {}
            for item in items.values():
                for book in item['covers']:
                    book['cover']=metadata.get(book['id'],{'state':'missing'})
            return items
