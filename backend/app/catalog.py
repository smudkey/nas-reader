"""Read a bounded set of cards without probing NAS files or loading cover blobs."""
import json
import unicodedata
from pathlib import Path

from fastapi import APIRouter, Body, HTTPException, Query

from .accounts import current_reader
from .covers import cover_metadata
from .storage import unpack
from .topics import add_topics, dashboard, filter_topics, tag_key, UNSORTED

ACTIVE = 'NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)'


def cards(db, ids):
    if not ids:
        return []
    marks = ','.join('?' for _ in ids)
    books = {}
    for row in db.execute(f'SELECT * FROM books WHERE id IN ({marks})', ids):
        item = unpack(row)
        books[row['id']] = dict(item, versions=[], progress=None)
    covers = cover_metadata(db, f' WHERE books.id IN ({marks})', ids)
    for bid, item in books.items():
        item['cover'] = covers.get(bid, {'state': 'missing'})
    for row in db.execute(f"""SELECT v.id,v.book_id,v.format,v.hash,COALESCE(sn.filename,v.path) path,v.available,v.pages,v.text_pages,
            p.position,p.updated FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id LEFT JOIN progress p ON p.version_id=v.id
            WHERE v.book_id IN ({marks}) ORDER BY v.created,v.id""", ids):
        version = unpack(row)
        book = books[row['book_id']]
        version['filename'] = Path(version.pop('path') or '').name
        updated, position = version.pop('updated'), version.pop('position')
        if updated and (not book['progress'] or updated > book['progress']['updated']):
            book['progress'] = dict(version_id=row['id'], position=position, updated=updated)
        book['versions'].append(version)
    return [books[bid] for bid in ids if bid in books]


def normalize(value):
    return unicodedata.normalize('NFKC', value or '').strip().lower()


def file_match(db, query):
    """Search file basenames (never the parent directory) and common format aliases."""
    db.create_function('basename',1,lambda path:(path or '').replace(chr(92),'/').rsplit('/',1)[-1])
    fmt=normalize(query).lstrip('*.')
    if fmt in ('md','markdown'):
        return "EXISTS(SELECT 1 FROM versions v WHERE v.book_id=books.id AND lower(v.format) IN ('md','markdown'))", []
    if fmt in ('txt','pdf','epub'):
        return "EXISTS(SELECT 1 FROM versions v WHERE v.book_id=books.id AND lower(v.format)=?)",[fmt]
    return "EXISTS(SELECT 1 FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id WHERE v.book_id=books.id AND instr(norm(basename(coalesce(sn.filename,v.path))),?)>0)",[normalize(query)]


def keyword_filter(db, filters, args, query, isbn):
    """Use the same metadata, tag aliases and file search for saved rules and live results."""
    db.create_function('norm', 1, normalize)
    term = normalize(query)
    fields = ('title','author','publisher','series','isbn','topic')
    terms = [f"(books.{field}<>'' AND instr(norm(books.{field}),?)>0)" for field in fields]
    args.extend([term]*len(fields))
    tag_test = "instr(norm(CAST(value AS TEXT)),?)>0"
    args.append(term)
    if tag_key(query) == '智能体':
        db.create_function('tag_key', 1, tag_key, deterministic=True)
        tag_test += " OR tag_key(value)='智能体'"
    terms.append(f"""(books.tags<>'[]' AND EXISTS(SELECT 1 FROM json_each(
        CASE WHEN json_valid(tags) THEN tags ELSE '[]' END) WHERE {tag_test}))""")
    clause, values = file_match(db,query)
    terms.append(clause)
    args.extend(values)
    if isbn:
        terms.append('books.isbn=?')
        args.append(isbn)
    filters.append('('+' OR '.join(terms)+')')


def routes(store):
    router = APIRouter(prefix='/api/catalog')

    @router.get('/summary')
    def summary():
        with store.db() as db:
            db.execute('BEGIN')
            counts = dict(db.execute(f"""SELECT count(*) books,coalesce(sum(favorite),0) favorite,
                coalesce(sum(status='reading'),0) reading,coalesce(sum(status='finished'),0) finished,
                coalesce(sum(status='to_read'),0) to_read FROM books WHERE {ACTIVE}""").fetchone())
            counts.update(dict(db.execute(f"""SELECT
                (SELECT count(*) FROM versions JOIN books ON books.id=versions.book_id WHERE {ACTIVE}) files,
                (SELECT count(*) FROM versions WHERE format='zip') archives,
                (SELECT count(*) FROM removed_books) removed,
                (SELECT count(*) FROM wishlist WHERE fulfilled_at IS NULL) wish_pending""").fetchone()))
            ids = [r[0] for r in db.execute(f"""SELECT books.id FROM progress p
                JOIN versions v ON v.id=p.version_id JOIN books ON books.id=v.book_id
                WHERE {ACTIVE} AND books.status='reading' GROUP BY books.id ORDER BY max(p.updated) DESC,books.id LIMIT 4""")]
            return dict(counts=counts, recent=cards(db, ids), **dashboard(db))

    @router.post('/pick')
    def pick(ids: list[str] = Body(embed=True), removed: bool = False):
        if len(ids) > 500:
            raise HTTPException(422, '每次最多查询 500 本图书')
        with store.db() as db:
            db.execute('BEGIN')
            condition = 'NOT '+ACTIVE if removed else ACTIVE
            allowed = {r[0] for r in db.execute('SELECT id FROM books WHERE '+condition+
                ' AND id IN (SELECT value FROM json_each(?))', (json.dumps(ids),))}
            return {'books': cards(db, [bid for bid in dict.fromkeys(ids) if bid in allowed])}

    @router.get('/notebooks')
    def notebooks():
        with store.db() as db:
            db.execute('BEGIN')
            items={}
            for row in db.execute('''SELECT books.id,title,author,r.book_id IS NOT NULL AS removed,
                v.id AS version,v.available FROM books JOIN (SELECT DISTINCT book_id FROM notes) n
                ON n.book_id=books.id LEFT JOIN removed_books r ON r.book_id=books.id
                LEFT JOIN versions v ON v.book_id=books.id ORDER BY v.created'''):
                book=items.setdefault(row['id'],dict(id=row['id'],title=row['title'],author=row['author'],
                    removed=bool(row['removed']),versions=[]))
                if row['version']:book['versions'].append(dict(id=row['version'],available=bool(row['available'])))
            return {'books':list(items.values())}

    @router.get('/page')
    def page(page: int = Query(1, ge=1), size: int = Query(24, ge=1, le=100),
             scope: str = 'all', status: str = '', fmt: str = '', q: str = '', isbn: str = '',
             index: bool = False, filenames: bool = True, topic: str = '', tag: str = ''):
        filters = ['NOT '+ACTIVE if scope == 'removed' else ACTIVE]
        args = []
        if scope in ('reading', 'finished', 'to_read'):
            filters.append('books.status=?')
            args.append(scope)
        if scope == 'favorite':
            filters.append('books.favorite=1')
        if status:
            filters.append('books.status=?')
            args.append(status)
        if fmt:
            fmt=normalize(fmt).lstrip('.')
            if fmt in ('md','markdown'):
                filters.append("EXISTS(SELECT 1 FROM versions WHERE book_id=books.id AND lower(format) IN ('md','markdown'))")
            else:
                filters.append('EXISTS(SELECT 1 FROM versions WHERE book_id=books.id AND lower(format)=?)')
                args.append(fmt)
        with store.db() as db:
            db.execute('BEGIN')
            filter_topics(db,filters,args,'',tag)
            if q:
                keyword_filter(db,filters,args,q,isbn)
            related={}
            if tag:
                group='SELECT topic,count(*) FROM books WHERE '+' AND '.join(filters)+' GROUP BY topic'
                related['topicCounts']={name or UNSORTED:count for name,count in db.execute(group,args)}
            filter_topics(db,filters,args,topic,'')
            where = ' FROM books WHERE '+' AND '.join(filters)
            order = 'books.created DESC,books.id'
            if scope == 'reading':
                order = """(SELECT max(updated) FROM versions v JOIN progress p ON p.version_id=v.id
                    WHERE v.book_id=books.id) DESC,books.title,books.id"""
            if index:
                # Only requested for locale-aware sorting and split author facets.
                entries=[unpack(r) for r in db.execute(
                    'SELECT id,title,author,publisher,tags,isbn,series,status,topic,favorite'+where+' ORDER BY '+order,args)]
                if filenames and not q:
                    lookup={row['id']:row for row in entries}
                    for bid,fmt,path in db.execute('SELECT v.book_id,v.format,coalesce(sn.filename,v.path) FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id WHERE v.book_id IS NOT NULL'):
                        if bid in lookup:
                            lookup[bid].setdefault('versions',[]).append(dict(format=fmt,filename=Path(path or '').name))
                return {'books':entries,**related}
            # A plain page needs only public IDs. Resolve private status/favorites
            # for the 24 resulting cards, rather than joining every user's state.
            if current_reader.get() and scope=='all' and not status:
                where=' FROM main.books AS books WHERE '+' AND '.join(filters)
            total = db.execute('SELECT count(*)'+where,args).fetchone()[0]
            current = min(page, max(1, (total+size-1)//size))
            ids = [r[0] for r in db.execute('SELECT id'+where+' ORDER BY '+order+' LIMIT ? OFFSET ?',
                                           (*args,size,(current-1)*size))]
            return dict(books=cards(db, ids), total=total, page=current, **related)

    from .workspace import add_workspace
    from .home import add_home
    add_home(router,store)
    from .interface_layout import add_layout
    add_layout(router,store)
    add_topics(router,store)
    add_workspace(router,store)
    return router
