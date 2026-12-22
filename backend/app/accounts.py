"""Account lifecycle and private reading projections for one shared library."""
from contextvars import ContextVar
from dataclasses import dataclass
from functools import lru_cache
from time import time
import json
import re
import sqlite3

from fastapi import HTTPException
from .storage import uid, now


@dataclass(frozen=True)
class Reader:
    name: str
    library: str
    writable: bool = True


# Absent on background workers, setup and the legacy owner's connections.
current_reader = ContextVar("current_reader", default=None)


def library_id(default):
    account = current_reader.get()
    return account.library if account else default


def reader_allowed(method, path):
    # Explicit reader API. New global maintenance routes default to administrator only.
    return any(re.fullmatch(pattern, path.removeprefix('/api/'))
               for pattern in READER_PATHS.get(method, ()))


READER_PATHS = {
    'GET': (r'about|statistics|shelves|notes|wishlist|books|preferences',
            r'books/[^/]+(?:/cover)?|versions/[^/]+/(?:content|file|reading-map|ocr)',
            r'versions/[^/]+/reader/(?:page|spine|resource)',
            r'progress/[^/]+|preferences/book/[^/]+',
            r'catalog/(?:page|summary|notebooks|shelf-summary|next/[^/]+/[^/]+)',
            r'mobile/(?:identity|wishlist|(?:state|cover)/[^/]+)'),
    'POST': (r'auth/logout|auth/password|activity|wishlist|notes|smart-shelves|search/text',
             r'catalog/(?:messages|pick|notes|queue|home|layout)|versions/[^/]+/search|mobile/(?:sync|wishlist)',
             r'shelves(?:/[^/]+/(?:move|books|books/remove))?'),
    'PATCH': (r'(?:books|notes|wishlist)/[^/]+|preferences(?:/book/[^/]+)?|shelves/[^/]+/name',),
    'PUT': (r'progress/[^/]+|shelves/[^/]+(?:/books/order)?',),
    'DELETE': (r'(?:notes|wishlist|shelves|preferences/book)/[^/]+',),
}


# These schemas intentionally mirror the original owner's private tables; their
# keys are prefixed with the account, including mobile idempotency receipts.
PRIVATE = {
    'progress': ('version_id TEXT,position TEXT,updated TEXT','version_id'),
    'notes': ('id TEXT,book_id TEXT,version_id TEXT,kind TEXT,quote TEXT,note TEXT,page INTEGER,anchor TEXT,color TEXT,important INTEGER,revision INTEGER,created TEXT,updated TEXT','id'),
    'shelves': ('id TEXT,name TEXT,book_ids TEXT','id'),
    'preferences': ('key TEXT,value TEXT','key'),
    'wishlist': ('id TEXT,title TEXT,author TEXT,isbn TEXT,note TEXT,created TEXT,fulfilled_at TEXT,book_id TEXT','id'),
    'intervals': ('id TEXT,book_id TEXT,version_id TEXT,start TEXT,end TEXT,sequence INTEGER','id'),
    'exposures': ('version_id TEXT,anchor TEXT,book_id TEXT,words INTEGER,first_at TEXT','version_id,anchor'),
    'reading_completions': ('id TEXT,book_id TEXT,recorded TEXT','id'),
    'mobile_operations': ('id TEXT,digest TEXT,result TEXT','id'),
}


def migrate(db):
    if 'user_id' not in {r[1] for r in db.execute('PRAGMA table_info(sessions)')}:
        db.execute("ALTER TABLE sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'admin'")
    if 'web_login' not in {r[1] for r in db.execute('PRAGMA table_info(sessions)')}:
        db.execute("ALTER TABLE sessions ADD COLUMN web_login INTEGER NOT NULL DEFAULT 0")
    db.execute('CREATE INDEX IF NOT EXISTS session_owner ON sessions(user_id)')
    db.execute("""CREATE TABLE IF NOT EXISTS reader_accounts(
        owner TEXT PRIMARY KEY REFERENCES users(id),library TEXT UNIQUE NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,created TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS reader_books(
        owner TEXT NOT NULL REFERENCES reader_accounts(owner),book_id TEXT NOT NULL,
        status TEXT NOT NULL,favorite INTEGER NOT NULL,PRIMARY KEY(owner,book_id))""")
    for name,(columns,key) in PRIVATE.items():
        db.execute(f"""CREATE TABLE IF NOT EXISTS reader_{name}(
            owner TEXT NOT NULL REFERENCES reader_accounts(owner),{columns},PRIMARY KEY(owner,{key}))""")
    for name,cols in [('notes','book_id,updated DESC,id'),('progress','updated DESC'),
                      ('intervals','julianday(end)'),('exposures','julianday(first_at)'),
                      ('notes','version_id'),('reading_completions','book_id,recorded')]:
        db.execute(f"CREATE INDEX IF NOT EXISTS reader_{name}_{re.split('[ ,(]',cols)[0]} ON reader_{name}(owner,{cols})")


@lru_cache(maxsize=2)
def _projection(writable):
    # Each connection has a fixed identity. No usernames or request data in DDL.
    sql = ["""
      CREATE TEMP VIEW books AS
        SELECT b.id,b.title,b.author,b.publisher,b.year,b.print_pages,b.tags,
               coalesce(r.favorite,0) favorite,coalesce(r.status,'to_read') status,
               b.created,b.updated,b.isbn,b.series,b.description,b.topic
        FROM main.books b LEFT JOIN reader_books r ON r.owner=reader_owner() AND r.book_id=b.id
        WHERE NOT EXISTS(SELECT 1 FROM main.removed_books x WHERE x.book_id=b.id);
      CREATE TEMP VIEW versions AS SELECT v.* FROM main.versions v WHERE v.book_id IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM main.removed_books x WHERE x.book_id=v.book_id);
      CREATE TEMP VIEW mobile_state AS SELECT 'library' AS key,reader_library() AS value;
    """]
    if writable:
        sql.append("""
      CREATE TEMP TRIGGER save_reader_book INSTEAD OF UPDATE OF favorite,status ON books BEGIN
        INSERT OR REPLACE INTO reader_books VALUES(reader_owner(),OLD.id,NEW.status,NEW.favorite);
      END;
        """)
    for name,(columns,key) in PRIVATE.items():
        fields=[field.split()[0] for field in columns.split(',')]
        defaults={'revision':'1','color':"'yellow'",'important':'0'}
        values=','.join(f'coalesce(NEW.{f},{defaults[f]})' if f in defaults else 'NEW.'+f for f in fields)
        order=' ORDER BY rowid' if name in ('shelves','preferences','intervals') else ''
        sql.append(f"""
          CREATE TEMP VIEW {name} AS SELECT {','.join(fields)} FROM reader_{name} WHERE owner=reader_owner(){order};
        """)
        if not writable:
            continue
        sql.append(f"""
          CREATE TEMP TRIGGER add_{name} INSTEAD OF INSERT ON {name} BEGIN
            INSERT INTO reader_{name} VALUES(reader_owner(),{values});
          END;
        """)
        if name in ('notes','shelves','preferences','wishlist'):
            changes=','.join(f'{f}=NEW.{f}' for f in fields if f!=key)
            sql.append(f"""
              CREATE TEMP TRIGGER edit_{name} INSTEAD OF UPDATE ON {name} BEGIN
                UPDATE reader_{name} SET {changes} WHERE owner=reader_owner() AND {key}=OLD.{key};
              END;
              CREATE TEMP TRIGGER remove_{name} INSTEAD OF DELETE ON {name} BEGIN
                DELETE FROM reader_{name} WHERE owner=reader_owner() AND {key}=OLD.{key};
              END;
            """)
    return ''.join(sql)


def bind(db, account):
    db.create_function('reader_owner',0,lambda:account.name,deterministic=True)
    db.create_function('reader_library',0,lambda:account.library,deterministic=True)
    db.executescript(_projection(account.writable))


def session(store, token):
    return store.one("""SELECT s.token,s.user_id,s.web_login,a.library FROM sessions s
        JOIN users u ON u.id=s.user_id LEFT JOIN reader_accounts a ON a.owner=u.id
        WHERE s.token=? AND s.expires>? AND (u.id='admin' OR a.enabled=1)""",(token,time()))


def username(value):
    name=str(value or '').strip().lower()
    if name in ('.','..') or not re.fullmatch(r'[a-z0-9_\u4e00-\u9fff.-]{1,40}',name):
        raise HTTPException(400,'账户名限 1–40 位中文、英文字母、数字、点、横线和下划线')
    return name


def add_accounts(app,store,password_hash):
    import hmac

    def new_password(body):
        value=body.get('password')
        if not isinstance(value,str) or not 12<=len(value)<=4096:
            raise HTTPException(400,'密码长度需为 12–4096 个字符')
        return password_hash(value)

    @app.get('/api/accounts')
    def accounts():
        return [dict(username=r['owner'],enabled=bool(r['enabled']),created=r['created'])
                for r in store.rows('SELECT owner,enabled,created FROM reader_accounts ORDER BY created')]

    @app.post('/api/accounts',status_code=201)
    def create(body:dict):
        name=username(body.get('username'))
        password=new_password(body)
        try:
            with store.db() as db:
                db.execute('INSERT INTO users(id,password) VALUES(?,?)',(name,password))
                db.execute('INSERT INTO reader_accounts(owner,library,created) VALUES(?,?,?)',(name,uid(),now()))
        except sqlite3.IntegrityError:
            raise HTTPException(409,'账户名已存在')
        return {'username':name}

    @app.patch('/api/accounts/{name}')
    def change(name:str,body:dict):
        name=username(name)
        password=new_password(body) if 'password' in body else None
        if not password and type(body.get('enabled')) is not bool:
            raise HTTPException(400,'请选择启用或停用')
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM reader_accounts WHERE owner=?',(name,)).fetchone():
                raise HTTPException(404,'读者不存在')
            if password:
                db.execute('UPDATE users SET password=? WHERE id=?',(password,name))
            else:
                db.execute('UPDATE reader_accounts SET enabled=? WHERE owner=?',(body['enabled'],name))
            db.execute('DELETE FROM sessions WHERE user_id=?',(name,))
        return {'ok':True}

    @app.post('/api/auth/password')
    def change_password(body:dict):
        name=current_reader.get().name if current_reader.get() else 'admin'
        old=store.one('SELECT password FROM users WHERE id=?',(name,))['password']
        supplied=body.get('current')
        if not isinstance(supplied,str) or not hmac.compare_digest(password_hash(supplied,old.split(':')[0]),old):
            raise HTTPException(400,'当前密码不正确')
        password=new_password(body)
        with store.db() as db:
            if not db.execute('UPDATE users SET password=? WHERE id=? AND password=?',(password,name,old)).rowcount:
                raise HTTPException(409,'密码已更改，请重新登录')
            db.execute('DELETE FROM sessions WHERE user_id=?',(name,))
        return {'ok':True}


def remap(db, books, versions):
    """Preserve all readers' references in the same transaction as a catalog merge."""
    if not books:
        return
    from .backup import memberships
    for src,dst in books.items():
        for table in ('notes','intervals','wishlist','reading_completions','exposures'):
            db.execute(f'UPDATE reader_{table} SET book_id=? WHERE book_id=?',(dst,src))
        db.execute("""INSERT INTO reader_books(owner,book_id,status,favorite)
            SELECT owner,?,status,favorite FROM reader_books WHERE book_id=?
            ON CONFLICT(owner,book_id) DO UPDATE SET favorite=max(favorite,excluded.favorite),
            status=CASE WHEN status='to_read' THEN excluded.status ELSE status END""",(dst,src))
        db.execute('DELETE FROM reader_books WHERE book_id=?',(src,))
        db.execute("UPDATE OR IGNORE reader_preferences SET key=? WHERE key=?",('reader:'+dst,'reader:'+src))
    for src,dst in versions.items():
        for table in ('notes','intervals','progress','exposures'):
            db.execute(f'UPDATE OR IGNORE reader_{table} SET version_id=? WHERE version_id=?',(dst,src))
    for owner,sid,raw in db.execute('SELECT owner,id,book_ids FROM reader_shelves').fetchall():
        ids=memberships(raw,books)
        if json.loads(raw)!=json.loads(ids):
            db.execute('UPDATE reader_shelves SET book_ids=? WHERE owner=? AND id=?',(ids,owner,sid))
