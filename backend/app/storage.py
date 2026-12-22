import json, sqlite3, uuid
from pathlib import Path
from contextlib import contextmanager
from datetime import datetime, timezone

def now():return datetime.now(timezone.utc).isoformat()
def uid():return uuid.uuid4().hex
def record_completion(db, bid):
    """Call in the writing transaction before setting status, never on backup adoption."""
    db.execute("""INSERT INTO reading_completions(id,book_id,recorded)
        SELECT ?,id,? FROM books WHERE id=? AND status IS NOT 'finished'""", (uid(),now(),bid))

def unpack(row):
    if row is None:return None
    result=dict(row)
    for k in ['tags','anchor','book_ids','value','position']:
        if k in result:
            try:result[k]=json.loads(result[k])
            except (TypeError,ValueError):pass
    for k in ['favorite','important','available']:
        if k in result:result[k]=bool(result[k])
    return result

class Store:
    def __init__(self,path):
        self.root=Path(path).resolve();self.root.mkdir(parents=True,exist_ok=True)
        for p in ['uploads','derived']: (self.root/p).mkdir(exist_ok=True)
        self.path=self.root/'reader.sqlite3'
        with self.db() as db:
            db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,password TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,title TEXT NOT NULL,author TEXT DEFAULT '',publisher TEXT DEFAULT '',year INTEGER,print_pages INTEGER,tags TEXT DEFAULT '[]',favorite INTEGER DEFAULT 0,status TEXT DEFAULT 'to_read',created TEXT,updated TEXT);
            CREATE TABLE IF NOT EXISTS removed_books(book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,removed_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,book_id TEXT REFERENCES books(id),hash TEXT UNIQUE,path TEXT,format TEXT,pages INTEGER DEFAULT 0,text_pages INTEGER DEFAULT 0,available INTEGER DEFAULT 1,error TEXT DEFAULT '',derived TEXT DEFAULT '',created TEXT);
            CREATE INDEX IF NOT EXISTS versions_book_cover ON versions(book_id,format,created);
            CREATE TABLE IF NOT EXISTS pending_topics(
                version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,
                title TEXT NOT NULL, subject TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS source_names(
                version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,filename TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS versions_source_path ON versions(path);
            CREATE TABLE IF NOT EXISTS scan_file_state(
                version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,
                path TEXT NOT NULL,
                signature TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS scan_file_state_path ON scan_file_state(path);
            CREATE TABLE IF NOT EXISTS automatic_covers(
                version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,
                revision TEXT,
                jpeg BLOB CHECK(length(jpeg)<=92160),
                retry_after INTEGER
            );
            CREATE TABLE IF NOT EXISTS manual_covers(
                book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
                revision TEXT NOT NULL,
                source TEXT NOT NULL CHECK(source IN ('upload','page')),
                page INTEGER,
                version_id TEXT REFERENCES versions(id) ON DELETE SET NULL,
                jpeg BLOB NOT NULL CHECK(length(jpeg)<=92160)
            );
            CREATE TABLE IF NOT EXISTS pages(version_id TEXT,n INTEGER,title TEXT,text TEXT,PRIMARY KEY(version_id,n));
            CREATE TABLE IF NOT EXISTS layouts(version_id TEXT PRIMARY KEY,source_hash TEXT NOT NULL,value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,book_id TEXT,version_id TEXT,kind TEXT,quote TEXT DEFAULT '',note TEXT DEFAULT '',page INTEGER DEFAULT 1,anchor TEXT DEFAULT '{}',color TEXT DEFAULT 'yellow',important INTEGER DEFAULT 0,revision INTEGER DEFAULT 1,created TEXT,updated TEXT);
            CREATE INDEX IF NOT EXISTS notes_book ON notes(book_id);
            CREATE INDEX IF NOT EXISTS notes_book_date ON notes(book_id,updated DESC,id);
            CREATE TABLE IF NOT EXISTS reading_completions(
                id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,recorded TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS completed_date ON reading_completions(book_id,recorded);
            CREATE TABLE IF NOT EXISTS progress(version_id TEXT PRIMARY KEY,position TEXT,updated TEXT);
            CREATE TABLE IF NOT EXISTS shelves(id TEXT PRIMARY KEY,name TEXT,book_ids TEXT);
            CREATE TABLE IF NOT EXISTS wishlist(
                id TEXT PRIMARY KEY,title TEXT NOT NULL,author TEXT NOT NULL DEFAULT '',
                isbn TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '',created TEXT NOT NULL,
                fulfilled_at TEXT,book_id TEXT REFERENCES books(id) ON DELETE SET NULL
            );
            CREATE INDEX IF NOT EXISTS wishlist_pending ON wishlist(id) WHERE fulfilled_at IS NULL;
            CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE IF NOT EXISTS directories(id TEXT PRIMARY KEY,path TEXT UNIQUE,name TEXT,recursive INTEGER DEFAULT 1,created TEXT);
            CREATE TABLE IF NOT EXISTS intervals(id TEXT PRIMARY KEY,book_id TEXT,version_id TEXT,start TEXT,end TEXT,sequence INTEGER);
            CREATE INDEX IF NOT EXISTS intervals_time ON intervals(start,end);
            CREATE TABLE IF NOT EXISTS exposures(version_id TEXT,anchor TEXT,book_id TEXT,words INTEGER,first_at TEXT,PRIMARY KEY(version_id,anchor));
            CREATE INDEX IF NOT EXISTS intervals_book_end ON intervals(book_id,julianday(end));
            CREATE INDEX IF NOT EXISTS intervals_end ON intervals(julianday(end));
            CREATE INDEX IF NOT EXISTS exposures_book_time ON exposures(book_id,julianday(first_at));
            CREATE INDEX IF NOT EXISTS exposures_time ON exposures(julianday(first_at));
            CREATE INDEX IF NOT EXISTS books_added ON books(created DESC,id);
            CREATE INDEX IF NOT EXISTS progress_recent ON progress(updated DESC);
            CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,type TEXT,version_id TEXT,start_page INTEGER,end_page INTEGER,status TEXT DEFAULT 'queued',progress INTEGER DEFAULT 0,total INTEGER DEFAULT 0,detail TEXT DEFAULT '',cancel INTEGER DEFAULT 0,created TEXT,updated TEXT);
            CREATE INDEX IF NOT EXISTS jobs_version_type ON jobs(version_id,type,created DESC);
            CREATE TABLE IF NOT EXISTS ocr_batches(
                job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,
                batch INTEGER, pages TEXT NOT NULL, PRIMARY KEY(job_id,batch)
            );
            CREATE TABLE IF NOT EXISTS ocr_pending(
                job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,
                page INTEGER, PRIMARY KEY(job_id,page)
            );
            CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status,updated);
            CREATE TABLE IF NOT EXISTS import_reports(
                job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS maintenance(
                id INTEGER PRIMARY KEY CHECK(id=1), daily TEXT, next_scan TEXT,
                reading_first INTEGER NOT NULL DEFAULT 1
            );
            INSERT OR IGNORE INTO maintenance(id) VALUES(1);
            CREATE TABLE IF NOT EXISTS job_reviews(
                job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, reviewed TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS scan_directories(
                job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE, directory_id TEXT,
                added INTEGER NOT NULL, PRIMARY KEY(directory_id,job_id)
            );
            CREATE INDEX IF NOT EXISTS scan_by_job ON scan_directories(job_id);
            CREATE TABLE IF NOT EXISTS scan_options(
                job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
                strategy TEXT NOT NULL CHECK(strategy IN ('incremental','full'))
            );
            ''')
            # Web and worker may start together; serialize the additive migration.
            db.execute('BEGIN IMMEDIATE')
            columns={r['name'] for r in db.execute('PRAGMA table_info(maintenance)')}
            for name,definition in [('io_mode',"TEXT NOT NULL DEFAULT 'balanced'"),('window_start','TEXT'),('window_end','TEXT')]:
                if name not in columns:
                    db.execute(f'ALTER TABLE maintenance ADD COLUMN {name} {definition}')
            from .accounts import migrate
            migrate(db)
            from .discovery import prepare_index
            self.search_index=prepare_index(db)
            if 'parent_id' not in {row['name'] for row in db.execute('PRAGMA table_info(jobs)')}:
                db.execute('ALTER TABLE jobs ADD COLUMN parent_id TEXT')
            book_columns={row['name'] for row in db.execute('PRAGMA table_info(books)')}
            for name in ('isbn','series','description','topic'):
                if name not in book_columns:
                    db.execute(f"ALTER TABLE books ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
            db.execute('CREATE INDEX IF NOT EXISTS books_topic ON books(topic)')
            # An explicit reset to 待分类 is also a decision, even if the old topic was empty.
            db.execute('''CREATE TRIGGER IF NOT EXISTS clear_pending_topic AFTER UPDATE OF topic ON books
                BEGIN DELETE FROM pending_topics WHERE version_id IN
                    (SELECT id FROM versions WHERE book_id=NEW.id); END''')
            from .job_center import ISSUES
            db.execute('CREATE INDEX IF NOT EXISTS reports_with_issues ON import_reports(job_id) WHERE '+ISSUES)
            db.execute('CREATE INDEX IF NOT EXISTS jobs_parent_created ON jobs(parent_id,created DESC)')
            if db.execute('PRAGMA user_version').fetchone()[0]<2:
                # Retry old failures/deferred PDF previews once. Do not clear
                # persisted JPEGs or manually selected covers on upgrade.
                db.execute("""DELETE FROM automatic_covers WHERE (revision IS NULL OR jpeg IS NULL) AND version_id IN
                    (SELECT id FROM versions WHERE format='pdf' AND available=1 AND pages>0)""")
                db.execute('PRAGMA user_version=2')
    @contextmanager
    def db(self):
        db=sqlite3.connect(self.path,timeout=30);db.row_factory=sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON');db.execute('PRAGMA busy_timeout=30000')
        try:
            from .accounts import bind,current_reader
            account=current_reader.get()
            if account:bind(db,account)
            yield db
            db.commit()
        except:db.rollback();raise
        finally:db.close()
    def rows(self,sql,args=()):
        with self.db() as d:return [unpack(r) for r in d.execute(sql,args).fetchall()]
    def one(self,sql,args=()):
        with self.db() as d:return unpack(d.execute(sql,args).fetchone())
    def run(self,sql,args=()):
        with self.db() as d:d.execute(sql,args)
