import os,json,secrets,hashlib,hmac,time,threading,sqlite3,csv,io
from pathlib import Path
from .release import DESKTOP, PRODUCT_NAME
from contextlib import asynccontextmanager
from datetime import datetime,timezone,date,timedelta
from urllib.parse import urlparse
from fastapi import FastAPI,Request,HTTPException,UploadFile,File,Form,Query
from fastapi.responses import FileResponse,JSONResponse,Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from . import accounts
from .storage import Store,uid,now,unpack,record_completion
from .library import import_file,SUPPORTED,version_file,check_indexed_source,VersionFileError
from .covers import add_cover_routes,cover_metadata
from . import backup as library_backup
from . import backup_export
from .job_center import UploadSummary,archive_upload
from .ingest import enqueue
from .maintenance import MaintenancePatch, settings as maintenance_settings
from .catalog_metadata import EDITABLE_BOOK_FIELDS,manual_metadata
from .wishlist import add_wishlist_routes,reconcile_wishlist
from .statistics import query_summary,reading_dates,dt
from .worker import loop,recover

class ReaderGZipMiddleware(GZipMiddleware):
    async def __call__(self,scope,receive,send):
        # Source downloads retain their original representation, and backup
        # attachments retain their content length for browser download progress.
        path=scope.get('path','')
        if scope['type']=='http' and (path.startswith('/api/versions/') and path.endswith('/file')
                                      or path.startswith('/api/books/') and path.endswith('/cover')
                                      or path in ('/api/backup/download','/api/backup/task/file','/api/restore/previous')):
            await self.app(scope,receive,send)
        else:await super().__call__(scope,receive,send)

def password_hash(password,salt=None):
    salt=salt or secrets.token_hex(16)
    return salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1).hex()

def create_app(data_dir=None,library_roots=None,start_worker=True):
    store=Store(data_dir or os.getenv('DATA_DIR','./data'))
    roots=[Path(p).resolve() for p in (library_roots if library_roots is not None else os.getenv('LIBRARY_DIRS','').split(os.pathsep)) if p]
    aliases={}
    for i,root in enumerate(roots,1):
        external=os.getenv(f'LIBRARY_HOST_ROOT_{i}')
        if external and external.startswith('/'):
            aliases.setdefault(external.rstrip('/') or '/',root)
    roots=[r for i,r in enumerate(roots) if not any(r.exists() and prev.exists() and r.samefile(prev) for prev in roots[:i])]
    token_file=store.root/'setup-token.txt'
    if not token_file.exists():token_file.write_text(secrets.token_urlsafe(24),encoding='utf-8')
    bootstrap=store.root/'bootstrap-password'
    if bootstrap.is_file():
        value=bootstrap.read_text(encoding='utf-8')
        if not store.one('SELECT id FROM users LIMIT 1'):
            if len(value)<12:raise RuntimeError('本机书库密码至少需要 12 个字符。' if DESKTOP else '安装密码至少需要 12 个字符，请在飞牛应用设置中重新配置')
            store.run('INSERT INTO users VALUES(?,?)',('admin',password_hash(value)))
        bootstrap.unlink()
    stop=threading.Event()
    @asynccontextmanager
    async def lifespan(app):
        thread=None
        if start_worker and os.getenv('RUN_WORKER','1')=='1':
            recover(store)
            thread=threading.Thread(target=loop,args=(store,roots,stop),daemon=True);thread.start()
        yield
        stop.set()
        if thread:thread.join(2)
    app=FastAPI(title=PRODUCT_NAME,lifespan=lifespan,docs_url=None,redoc_url=None)
    app.add_middleware(ReaderGZipMiddleware,minimum_size=1000,compresslevel=4)
    accounts.add_accounts(app,store,password_hash)
    app.state.store=store;app.state.roots=roots
    backup_progress=backup_export.DownloadProgress()
    app.include_router(backup_export.routes(store))
    from .mobile_sync import routes as mobile_routes
    app.include_router(mobile_routes(store, roots))
    from .announcements import add_messages
    add_messages(app,store)
    message_library=store.one("SELECT value FROM mobile_state WHERE key='library'")['value']
    from .reader_parts import routes as reader_routes
    app.include_router(reader_routes(store, roots))
    from .catalog import routes as catalog_routes
    app.include_router(catalog_routes(store))
    from .discovery import routes as discovery_routes
    app.include_router(discovery_routes(store))
    from .restore_jobs import routes as restore_routes
    app.include_router(restore_routes(store,roots))
    add_cover_routes(app,store,roots)
    add_wishlist_routes(app,store)
    def safe_path(path):
        p=Path(path).resolve()
        if not any(p.is_relative_to(r) for r in roots+[store.root/'uploads',store.root/'derived']):raise HTTPException(403,'文件不在已授权目录')
        if not p.is_file():raise HTTPException(404,'找不到原文件，请确认所在磁盘已连接，然后重新扫描文件夹。' if DESKTOP else '原文件暂不可访问，请检查 NAS 挂载并重新扫描')
        return p
    def directory_path(path):
        raw=str(path)
        if not raw or chr(0) in raw:raise HTTPException(400,'请选择文档目录')
        candidate=Path(raw)
        if not any(candidate.is_relative_to(root) for root in roots):
            for external,internal in sorted(aliases.items(),key=lambda x:-len(x[0])):
                if raw==external or raw.startswith(external.rstrip('/')+'/'):
                    candidate=internal/raw[len(external):].lstrip('/')
                    break
        try:
            p=candidate.resolve()
            if not any(p.is_relative_to(r) for r in roots):
                raise HTTPException(403,'此路径不在已选文件夹中，请通过「添加 → 扫描文件夹」重新选择。' if DESKTOP else '该路径不在已配置的根目录内，请检查 NAS 应用的目录设置和读取授权。')
            if not p.is_dir():raise HTTPException(404,'文件夹不存在或无法访问，请检查磁盘连接和读取权限。' if DESKTOP else '目录不存在或无权访问，请检查 NAS 挂载并重新扫描')
        except (OSError,RuntimeError):
            raise HTTPException(403,'无法打开目录，请检查路径和读取权限。')
        return p
    def display_path(path):
        p=Path(path)
        for external,internal in sorted(aliases.items(),key=lambda x:-len(x[1].parts)):
            if p==internal:return external
            if p.is_relative_to(internal):return external.rstrip('/')+'/'+p.relative_to(internal).as_posix()
        return str(path)
    def directory_info(record):
        path=Path(record['path'])
        shown=display_path(path)
        # Older mounts were named after the Docker target by default.
        name=record['name']
        if path in roots and name==path.name and shown!=str(path):
            name=Path(shown).name or shown
        return {**record,'name':name,'display_path':shown,'available':path.is_dir()}
    def redact_source(v):
        v['path']=Path(v.get('path') or '').name
        v.pop('derived',None)
        if v.get('error'):v['error']='原文件不可用或解析失败，请联系管理员'
    def book(bid):
        b=store.one('SELECT * FROM books WHERE id=?',(bid,))
        if not b:raise HTTPException(404,'图书不存在')
        b['removed']=store.one('SELECT book_id FROM removed_books WHERE book_id=?',(bid,)) is not None
        b['versions']=store.rows('SELECT v.*,sn.filename FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id WHERE v.book_id=? ORDER BY created',(bid,))
        for v in b['versions']:
            v['available']=bool(v['available']) and Path(v['path']).is_file();v['filename']=v.get('filename') or Path(v['path']).name
        p=store.one('SELECT p.* FROM progress p JOIN versions v ON v.id=p.version_id WHERE v.book_id=? ORDER BY p.updated DESC LIMIT 1',(bid,))
        if accounts.current_reader.get():
            for v in b['versions']:redact_source(v)
        b['progress']=p
        with store.db() as d:
            d.execute('BEGIN')
            b['cover']=cover_metadata(d,' WHERE books.id=?',(bid,)).get(bid,{'state':'missing'})
        return b
    failures={}
    @app.middleware('http')
    async def security(request:Request,call_next):
        context=None
        path=request.url.path
        if path.startswith('/api/'):
            if request.method not in ['GET','HEAD','OPTIONS']:
                origin=request.headers.get('origin')
                allowed={request.headers.get('host',''),*(value.strip() for value in os.getenv('ALLOWED_HOSTS','127.0.0.1:5173,localhost:5173,127.0.0.1:5174,localhost:5174').split(',') if value.strip())}
                valid_origin=not origin
                if origin:
                    try:
                        parsed=urlparse(origin)
                        web_origin=parsed.scheme in ['http','https'] and bool(parsed.netloc) and parsed.username is None and parsed.password is None and not (parsed.path or parsed.params or parsed.query or parsed.fragment)
                        # Sec-Fetch-Site is set by the browser and cannot be set by
                        # page JavaScript. It describes the public request before
                        # an NAS gateway rewrites Host; forwarded hosts alone do
                        # not establish a trusted origin.
                        valid_origin=web_origin and (parsed.netloc in allowed or request.headers.get('sec-fetch-site')=='same-origin')
                    except ValueError:valid_origin=False
                if request.headers.get('x-requested-with')!='NASReader' or not valid_origin:return JSONResponse({'detail':'请求来源校验失败，请刷新页面后重试'},403)
            if path not in ['/api/health','/api/auth/status','/api/auth/setup','/api/auth/login','/api/auth/local-setup-code']:
                token=request.cookies.get('reader_session','')
                session=accounts.session(store,hashlib.sha256(token.encode()).hexdigest()) if token else None
                if not session:return JSONResponse({'detail':'请先登录'},401)
                request.state.session_hash=session['token']
                request.state.web_login=session['web_login']
                if session['user_id']!='admin':
                    if not accounts.reader_allowed(request.method,path):
                        return JSONResponse({'detail':'此项操作需要书库管理员权限'},403)
                    writable=request.method!='GET' or path.endswith('/wishlist')
                    context=accounts.current_reader.set(accounts.Reader(session['user_id'],session['library'],writable))
        try:
            response=await call_next(request)
        finally:
            if context is not None:accounts.current_reader.reset(context)
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Referrer-Policy']='same-origin'
        response.headers['Content-Security-Policy']="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' blob: 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' blob: https://raw.githubusercontent.com/smudkey/nas-reader/main/frontend/src/announcements.json; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
        if path.startswith('/api/'):
            if not (path.startswith('/api/books/') and path.endswith('/cover') and response.headers.get('Cache-Control')=='private, no-cache'):
                response.headers['Cache-Control']='no-store'
        elif not path.startswith('/assets/'):response.headers['Cache-Control']='no-cache'
        return response
    def browser_request(request):
        headers=request.headers
        return (any(k in headers for k in ('origin','referer','sec-fetch-mode','sec-fetch-site','sec-fetch-dest'))
                or 'mozilla/' in headers.get('user-agent','').lower())
    def login_response(request,name='admin',verified=None):
        token=secrets.token_urlsafe(32)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            if verified is not None and not db.execute('''SELECT 1 FROM users u LEFT JOIN reader_accounts a
                    ON a.owner=u.id WHERE u.id=? AND u.password=? AND (u.id='admin' OR a.enabled=1)''',
                    (name,verified)).fetchone():
                raise HTTPException(401,'账户不可用或密码已更改')
            db.execute('DELETE FROM sessions WHERE expires<=?',(time.time(),))
            db.execute('INSERT INTO sessions(token,expires,user_id,web_login) VALUES(?,?,?,?)',
                       (hashlib.sha256(token.encode()).hexdigest(),time.time()+30*86400,name,browser_request(request)))
        r=JSONResponse({'ok':True});r.set_cookie('reader_session',token,max_age=30*86400,httponly=True,samesite='strict',secure=os.getenv('COOKIE_SECURE')=='1');return r
    @app.get('/api/health')
    def health():return {'ok':True}
    @app.get('/api/about')
    def about():
        from .release import information
        return information()
    @app.get('/api/auth/status')
    def status(request:Request):
        token=request.cookies.get('reader_session','')
        session=accounts.session(store,hashlib.sha256(token.encode()).hexdigest()) if token else None
        result={'needs_setup':not bool(store.one('SELECT id FROM users LIMIT 1')),'authenticated':bool(session)}
        if session:
            result.update(username=session['user_id'],library=session['library'] or message_library,role='admin' if session['user_id']=='admin' else 'reader')
        return result
    @app.post('/api/auth/setup')
    def setup(body:dict,request:Request):
        if store.one('SELECT id FROM users LIMIT 1'):raise HTTPException(409,'管理员已创建，请登录')
        if not hmac.compare_digest(str(body.get('token','')).strip(),token_file.read_text().strip()):raise HTTPException(403,'设置码不正确')
        if len(body.get('password',''))<12:raise HTTPException(400,'密码至少 12 个字符')
        try:store.run('INSERT INTO users VALUES(?,?)',('admin',password_hash(body['password'])))
        except sqlite3.IntegrityError:raise HTTPException(409,'管理员已创建')
        return login_response(request)
    @app.get('/api/auth/local-setup-code')
    def local_setup_code(request:Request):
        peer=request.client.host if request.client else ''
        hostname=urlparse('http://'+request.headers.get('host','')).hostname
        if peer not in ['127.0.0.1','::1'] or hostname not in ['127.0.0.1','localhost','::1'] or any(h in request.headers for h in ['x-forwarded-for','forwarded','x-forwarded-host']):
            raise HTTPException(403,'请从本机打开书香纳馆，完成首次设置。' if DESKTOP else '远程访问请使用 NAS 数据目录中的首次设置码')
        if store.one('SELECT id FROM users LIMIT 1'):raise HTTPException(409,'初始化已完成，请登录')
        return {'token':token_file.read_text().strip()}
    @app.post('/api/auth/login')
    def login(body:dict,request:Request):
        host=request.client.host if request.client else 'local';tries=[t for t in failures.get(host,[]) if time.time()-t<300]
        if len(tries)>=10:raise HTTPException(429,'尝试次数较多，请五分钟后重试')
        name=accounts.username(body.get('username','admin'))
        user=store.one('SELECT * FROM users WHERE id=?',(name,));value=body.get('password','')
        if not user or not isinstance(value,str) or len(value)>4096 or not hmac.compare_digest(password_hash(value,user['password'].split(':')[0]),user['password']):
            failures[host]=tries+[time.time()];raise HTTPException(401,'密码不正确')
        failures.pop(host,None);return login_response(request,name,user['password'])
    @app.post('/api/auth/logout')
    def logout(request:Request):
        store.run('DELETE FROM sessions WHERE token=?',(hashlib.sha256(request.cookies.get('reader_session','').encode()).hexdigest(),))
        r=JSONResponse({'ok':True});r.delete_cookie('reader_session');return r
    @app.get('/api/books')
    def books(include_removed:bool=False,removed:bool=False):
        active='NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)'
        where=' WHERE EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)' if removed else '' if include_removed else ' WHERE '+active
        # A single read snapshot avoids four connections per book. Listing uses
        # scan/verification availability: probing every NAS file stalls startup.
        # Detail and file/content endpoints still validate the selected source.
        with store.db() as d:
            d.execute('BEGIN')
            data=[unpack(r) for r in d.execute('SELECT books.*,EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id) removed FROM books'+where+' ORDER BY books.created DESC')]
            by_id={b['id']:b for b in data}
            for b in data:b['removed']=bool(b['removed']);b['versions']=[];b['progress']=None
            for row in d.execute('SELECT v.*,sn.filename FROM versions v LEFT JOIN source_names sn ON sn.version_id=v.id JOIN books ON books.id=v.book_id'+where+' ORDER BY v.created'):
                v=unpack(row);v['filename']=v.get('filename') or Path(v['path']).name
                if accounts.current_reader.get():redact_source(v)
                by_id[v['book_id']]['versions'].append(v)
            for row in d.execute('SELECT p.*,v.book_id FROM progress p JOIN versions v ON v.id=p.version_id JOIN books ON books.id=v.book_id'+where+' ORDER BY p.updated DESC'):
                p=unpack(row);b=by_id[p.pop('book_id')]
                if b['progress'] is None:b['progress']=p
            covers=cover_metadata(d,where)
            for b in data:b['cover']=covers.get(b['id'],{'state':'missing'})
            counts=dict(d.execute('SELECT (SELECT count(*) FROM books WHERE '+active+') books,(SELECT count(*) FROM versions JOIN books ON books.id=versions.book_id WHERE '+active+") files,(SELECT count(*) FROM versions WHERE format='zip') archives,(SELECT count(*) FROM wishlist WHERE fulfilled_at IS NULL) wish_pending").fetchone())
            wish_pending=counts.pop('wish_pending')
            archives=[dict(r) for r in d.execute("SELECT id,path,format FROM versions WHERE format='zip'")]
        return {'books':data,'counts':counts,'archives':archives,'wish_pending':wish_pending}
    def change_book_membership(body,removed):
        ids=body.get('book_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or not i for i in ids):raise HTTPException(400,'请选择1至500本图书')
        ids=list(dict.fromkeys(ids));placeholders=','.join('?' for _ in ids)
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if d.execute('SELECT count(*) FROM books WHERE id IN ('+placeholders+')',ids).fetchone()[0]!=len(ids):raise HTTPException(400,'部分图书已不存在，请刷新后重试')
            if removed:d.executemany('INSERT OR IGNORE INTO removed_books VALUES(?,?)',[(bid,now()) for bid in ids])
            else:d.execute('DELETE FROM removed_books WHERE book_id IN ('+placeholders+')',ids)
            reconcile_wishlist(d)
        return {'ok':True,'count':len(ids),'removed':removed,'original_files_preserved':True}
    @app.post('/api/books/remove')
    def remove_books(body:dict):return change_book_membership(body,True)
    @app.post('/api/books/restore')
    def restore_books(body:dict):return change_book_membership(body,False)
    @app.get('/api/books/{bid}')
    def detail(bid:str):return book(bid)
    @app.patch('/api/books/{bid}')
    def edit(bid:str,body:dict):
        if accounts.current_reader.get() and set(body)-{'status','favorite'}:
            raise HTTPException(403,'仅管理员可以编辑公共书目')
        # Older screens may still try to apply cached candidates. Never turn
        # such a fill-only request into a normal overwrite.
        if body.get('fill_missing') is True:raise HTTPException(400,'在线资料查找已移除，请手工编辑图书资料')
        fields=manual_metadata({k:v for k,v in body.items() if k in EDITABLE_BOOK_FIELDS})
        for k in ('title','author','publisher'):
            if k in fields and (not isinstance(fields[k],str) or (k=='title' and not fields[k].strip())):
                raise HTTPException(400,'书名不能为空或图书资料格式无效')
        if 'status' in fields and fields['status'] not in ['to_read','reading','finished']:raise HTTPException(400,'阅读状态无效')
        for k in ['year','print_pages']:
            if k in fields and fields[k] is not None and (type(fields[k]) is not int or fields[k]<1 or fields[k]>(9999 if k=='year' else 100000)):raise HTTPException(400,'年份或页数无效')
        if 'tags' in fields:
            tags=fields['tags']
            if not isinstance(tags,list) or len(tags)>100 or any(not isinstance(tag,str) or len(tag)>120 for tag in tags):
                raise HTTPException(400,'标签格式无效')
            fields['tags']=json.dumps(list(dict.fromkeys(t.strip() for t in tags if t.strip())),ensure_ascii=False)
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if not d.execute('SELECT 1 FROM books WHERE id=?',(bid,)).fetchone():raise HTTPException(404,'图书不存在')
            if fields.get('topic'):
                from .topics import require_topic
                require_topic(d,fields['topic'])
            if fields.get('status')=='finished':record_completion(d,bid)
            if fields:
                if not accounts.current_reader.get():fields['updated']=now()
                d.execute('UPDATE books SET '+','.join(k+'=?' for k in fields)+' WHERE id=?',(*fields.values(),bid))
            if fields.keys() & {'title','author','isbn'}:reconcile_wishlist(d)
        return book(bid)
    @app.post('/api/books/{bid}/merge')
    def merge(bid:str,body:dict):
        book(bid);other=body.get('other_id');book(other)
        if other==bid:raise HTTPException(400,'请选择另一条图书记录')
        with store.db() as d:
            d.execute("UPDATE books SET topic=(SELECT topic FROM books WHERE id=?) WHERE id=? AND topic=''",(other,bid))
            for table in ['versions','notes','intervals','exposures','reading_completions']:d.execute(f'UPDATE {table} SET book_id=? WHERE book_id=?',(bid,other))
            d.execute('UPDATE wishlist SET book_id=? WHERE book_id=?',(bid,other))
            d.execute('UPDATE OR IGNORE manual_covers SET book_id=? WHERE book_id=?',(bid,other))
            for shelf in store.rows('SELECT * FROM shelves'):
                ids=list(dict.fromkeys(bid if x==other else x for x in shelf['book_ids']))
                d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(ids),shelf['id']))
            accounts.remap(d,{other:bid},{})
            d.execute('DELETE FROM books WHERE id=?',(other,))
            reconcile_wishlist(d)
        return book(bid)
    def append_shelf_in_db(d,sid,ids,missing_ok=False):
        row=d.execute('SELECT book_ids FROM shelves WHERE id=?',(sid,)).fetchone()
        if not row:
            if missing_ok:return False
            raise HTTPException(404,'书单已不存在，请刷新后重试')
        placeholders=','.join('?' for _ in ids)
        count=d.execute('SELECT count(*) FROM books WHERE id IN ('+placeholders+') AND NOT EXISTS(SELECT 1 FROM removed_books r WHERE r.book_id=books.id)',ids).fetchone()[0]
        if count!=len(ids):raise HTTPException(400,'部分图书已不存在或已移出书库，请刷新后重试')
        current=json.loads(row['book_ids'])
        if not isinstance(current,list) or any(not isinstance(i,str) for i in current):raise HTTPException(409,'书单记录格式异常，请检查备份或重新保存书单')
        merged=list(dict.fromkeys(current+ids))
        d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(merged),sid))
        return True
    @app.post('/api/upload')
    async def upload(file:UploadFile=File(...),shelf_id:str|None=Form(None)):
        ext=Path(file.filename or '').suffix.lower()
        if ext not in SUPPORTED:raise HTTPException(400,'支持 PDF、EPUB、TXT、Markdown 和 ZIP')
        if shelf_id and not store.one('SELECT id FROM shelves WHERE id=?',(shelf_id,)):raise HTTPException(404,'当前书单已不存在，请刷新后重试')
        if shelf_id and ext=='.zip':raise HTTPException(400,'ZIP 是归档文件，请在总书库上传；书单支持 PDF、EPUB、TXT 和 Markdown 图书')
        target=store.root/'uploads'/(uid()+ext);size=0
        try:
            with target.open('wb') as out:
                while chunk:=await file.read(1024*1024):
                    size+=len(chunk)
                    if size>300*1024*1024:raise HTTPException(413,'单个文件上限为 300MB')
                    out.write(chunk)
            bid,outcome,_=await __import__('starlette.concurrency',fromlist=['run_in_threadpool']).run_in_threadpool(
                import_file,store,target,roots,original_name=file.filename,report=True)
            if bid:
                warning=''
                with store.db() as d:
                    d.execute('BEGIN IMMEDIATE')
                    # Explicit upload is an intentional re-add; automatic scans
                    # continue to preserve removed state.
                    if d.execute('DELETE FROM removed_books WHERE book_id=?',(bid,)).rowcount:reconcile_wishlist(d)
                    if shelf_id and not append_shelf_in_db(d,shelf_id,[bid],missing_ok=True):warning='上传期间书单已被移除，图书已保存在总书库中'
                result=book(bid)
                result['upload_outcome']=outcome
                result['shelf_id']=shelf_id if shelf_id and not warning else None
                if warning:result['warning']=warning
                return result
            return {'archive':True,'upload_outcome':outcome}
        finally:
            # Only discard the temporary copy created by this request, and
            # only if the library did not adopt it as an original source.
            if not store.one('SELECT id FROM versions WHERE path=?',(str(target),)):target.unlink(missing_ok=True)
    @app.get('/api/versions/{vid}/file')
    def file(vid:str,request:Request,original:bool=False):
        # Native offline clients request originals explicitly. Keep the
        # browser on the reader representations, including pre-upgrade logins.
        if request.state.web_login or browser_request(request) or request.headers.get('x-requested-with')!='NASReader':
            raise HTTPException(403,'网页仅支持在线阅读，下载原书请使用安卓客户端')
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        try:path=version_file(store,v,roots,prefer_derived=not original)
        except VersionFileError as e:raise HTTPException(e.status,e.detail)
        return FileResponse(path,media_type='application/pdf' if v['format']=='pdf' else 'application/octet-stream')
    @app.get('/api/versions/{vid}/reading-map')
    def reading_map(vid:str):
        from .reading_map import reading_map as build_map
        version=store.one('SELECT id,format,hash FROM versions WHERE id=?',(vid,))
        if not version:raise HTTPException(404,'版本不存在')
        return build_map(store,version)
    @app.get('/api/versions/{vid}/content')
    def content(vid:str,structure:bool=False,start:int=Query(0,ge=0,le=1000000),limit:int|None=Query(None,ge=1,le=128)):
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        try:check_indexed_source(store,v,roots)
        except VersionFileError as e:v['available']=False;v['error']=e.detail
        if v['available'] and not v['text_pages'] and v['format'] in ('md','markdown','txt'):
            from .library import rebuild_missing_pages
            try:
                rebuild_missing_pages(store,v,version_file(store,v,roots))
                v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
            except VersionFileError as e:v['available']=False;v['error']=e.detail
        result={'version':v}
        if limit is None:
            result['sections']=store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n',(vid,))
        else:
            with store.db() as db:
                db.execute('BEGIN')
                result['total']=db.execute('SELECT count(*) FROM pages WHERE version_id=?',(vid,)).fetchone()[0]
                result['sections']=[dict(r) for r in db.execute(
                    'SELECT n,title,text FROM pages WHERE version_id=? AND n>=? ORDER BY n LIMIT ?',(vid,start,limit))]
        if start and result['sections'] and v['format'] in ('md','markdown'):
            from .reading_map import initial_fence
            marker=initial_fence(store,v,start)
            if marker:result['sections'][0]['fenceStart']=marker
        if structure:
            from .structure import LAYOUT_REVISION, layout_source_key, queue_layout
            key=layout_source_key(v)
            # Resumed books may open halfway through an older layout.
            stale_layout=v['format'] in ('pdf','epub') and start and not store.one(
                'SELECT 1 FROM layouts WHERE version_id=? AND source_hash=?',(vid,key))
            result['layout_pending']=queue_layout(store,v) if not start or stale_layout else False
            keys=(vid,key,v['hash'],f"{v['hash']}:layout-{LAYOUT_REVISION}",f"{v['hash']}:layout-3",f"{v['hash']}:layout-4")
            if limit is not None:
                with store.db() as db:
                    where=' FROM layouts WHERE version_id=? AND source_hash IN (?,?,?,?,?)'
                    layout={'sections':{}}
                    meta=db.execute("""SELECT json_extract(value,'$.typography'),
                        CASE WHEN ?=0 THEN json_extract(value,'$.outline') END"""+where,(start,*keys)).fetchone()
                    if meta:
                        if meta[0]:layout['typography']=json.loads(meta[0])
                        if meta[1]:layout['outline']=json.loads(meta[1])
                    rows=db.execute("""SELECT j.key,j.value FROM layouts,json_each(layouts.value,'$.sections') j
                        WHERE version_id=? AND source_hash IN (?,?,?,?,?) AND CAST(j.key AS INTEGER) BETWEEN ? AND ?""",
                        (*keys,start,start+limit-1))
                    layout['sections']={r[0]:json.loads(r[1]) for r in rows}
            else:
                cached=store.one('SELECT value FROM layouts WHERE version_id=? AND source_hash IN (?,?,?,?,?)',keys)
                layout=cached['value'] if cached else {}
            for section in result['sections']:section['structure']=layout.get('sections',{}).get(str(section['n']),[])
            result['outline']=layout.get('outline',[])
            if layout.get('typography'):result['typography']=layout['typography']
        if accounts.current_reader.get():redact_source(v)
        return result
    @app.get('/api/versions/{vid}/ocr')
    def ocr_updates(vid:str,job:str='',after:int=Query(-1,ge=-1)):
        with store.db() as db:
            db.execute('BEGIN')
            item=db.execute("""SELECT id,status,progress,total FROM jobs WHERE type='ocr' AND version_id=?
                AND ((?='' AND status IN ('running','queued')) OR id=?)
                ORDER BY created DESC LIMIT 1""",(vid,job,job)).fetchone()
            if not item:return {'job':None}
            batch=db.execute('SELECT batch,pages FROM ocr_batches WHERE job_id=? AND batch>? ORDER BY batch LIMIT 1',
                             (item['id'],after)).fetchone()
            sections=[]
            if batch:
                sections=[dict(r) for r in db.execute("""SELECT n,title,text FROM pages WHERE version_id=?
                    AND n IN (SELECT value-1 FROM json_each(?)) ORDER BY n""",(vid,batch['pages']))]
            return {'job':dict(item),'batch':batch['batch'] if batch else None,'sections':sections}
    @app.get('/api/notes')
    def notes(book_id:str|None=None):return store.rows('SELECT * FROM notes '+('WHERE book_id=? ' if book_id else '')+'ORDER BY updated DESC',(book_id,) if book_id else ())
    @app.post('/api/notes')
    def add_note(body:dict):
        book(body['book_id']);kind=body.get('kind','annotation')
        if kind not in ['annotation','highlight','bookmark','book','region']:raise HTTPException(400,'记录类型无效')
        vid=body.get('version_id')
        if vid and not store.one('SELECT id FROM versions WHERE id=? AND book_id=?',(vid,body['book_id'])):raise HTTPException(400,'版本不属于这本书')
        nid=uid();store.run('INSERT INTO notes(id,book_id,version_id,kind,quote,note,page,anchor,color,important,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',(nid,body['book_id'],vid,kind,str(body.get('quote',''))[:30000],str(body.get('note',''))[:100000],body.get('page',1),json.dumps(body.get('anchor',{})),body.get('color','yellow'),body.get('important') is True,now(),now()))
        return store.one('SELECT * FROM notes WHERE id=?',(nid,))
    @app.patch('/api/notes/{nid}')
    def edit_note(nid:str,body:dict):
        n=store.one('SELECT * FROM notes WHERE id=?',(nid,))
        if not n:raise HTTPException(404,'记录不存在')
        with store.db() as d:
            revision=body.get('revision');fields={k:body[k] for k in ['note','color','important'] if k in body}
            if not fields:return n
            d.execute('UPDATE notes SET '+','.join(k+'=?' for k in fields)+',revision=revision+1,updated=? WHERE id=? AND revision=?',(*fields.values(),now(),nid,revision))
            if not d.total_changes:raise HTTPException(409,'记录已在其他设备修改；请复制当前内容并刷新后合并')
        return store.one('SELECT * FROM notes WHERE id=?',(nid,))
    @app.delete('/api/notes/{nid}')
    def delete_note(nid:str,undo_highlight:bool=False):
        with store.db() as db:
            if undo_highlight:
                db.execute("DELETE FROM notes WHERE id=? AND kind='highlight' AND revision=1 AND note=''",(nid,))
                if not db.total_changes:raise HTTPException(409,'该标记已变化，已保留最新记录。')
            else:db.execute('DELETE FROM notes WHERE id=?',(nid,))
        return {'ok':True}
    @app.get('/api/progress/{vid}')
    def progress(vid:str):
        p=store.one('SELECT * FROM progress WHERE version_id=?',(vid,));return p['position'] if p else {}
    @app.put('/api/progress/{vid}')
    def save_progress(vid:str,body:dict):
        v=store.one('SELECT * FROM versions WHERE id=?',(vid,))
        if not v:raise HTTPException(404,'版本不存在')
        completed=body.get('completed') is True
        restart=body.get('restart') is True
        if restart and completed:raise HTTPException(422,'无法同时重新阅读和标为已读')
        position={key:value for key,value in body.items() if key not in ('completed','restart')}
        with store.db() as d:
            d.execute('INSERT OR REPLACE INTO progress VALUES(?,?,?)',(vid,json.dumps(position),now()))
            if completed:record_completion(d,v['book_id'])
            d.execute("UPDATE books SET status=CASE WHEN ? THEN 'finished' WHEN ? OR status='to_read' THEN 'reading' ELSE status END WHERE id=?",(completed,restart,v['book_id']))
        return position
    @app.get('/api/preferences')
    def preferences():
        from .preferences import validated_preferences
        p=store.one("SELECT value FROM preferences WHERE key='reader'");return validated_preferences(p['value'] if p else {},strict=False)
    @app.patch('/api/preferences')
    def save_preferences(body:dict):
        from .preferences import validated_preferences
        try:patch=validated_preferences(body)
        except ValueError as e:raise HTTPException(400,str(e))
        value={**preferences(),**patch};store.run("INSERT OR REPLACE INTO preferences VALUES('reader',?)",(json.dumps(value),));return value
    @app.get('/api/preferences/book/{bid}')
    def book_preferences(bid:str):
        from .preferences import validated_preferences
        if not store.one('SELECT id FROM books WHERE id=?',(bid,)):
            raise HTTPException(404,'图书不存在')
        saved=store.one('SELECT value FROM preferences WHERE key=?',('reader:'+bid,))
        return {'specific':bool(saved),'values':validated_preferences(saved['value'],strict=False) if saved else preferences()}

    @app.patch('/api/preferences/book/{bid}')
    def save_book_preferences(bid:str,body:dict):
        from .preferences import validated_preferences
        current=book_preferences(bid)
        try:patch=validated_preferences(body)
        except ValueError as e:raise HTTPException(400,str(e))
        value={**current['values'],**patch}
        store.run('INSERT OR REPLACE INTO preferences VALUES(?,?)',('reader:'+bid,json.dumps(value)))
        return value

    @app.delete('/api/preferences/book/{bid}')
    def reset_book_preferences(bid:str):
        store.run('DELETE FROM preferences WHERE key=?',('reader:'+bid,))
        return preferences()

    def ordered_shelves(d):
        rows=[{**dict(r),'book_ids':json.loads(r['book_ids'])} for r in d.execute('SELECT * FROM shelves')]
        saved=d.execute("SELECT value FROM preferences WHERE key='shelf_order'").fetchone()
        order=json.loads(saved['value']) if saved else []
        ranks={sid:i for i,sid in enumerate(order)}
        # Hide only the retired system queue; preserve its records and other lists.
        legacy=d.execute("SELECT value FROM preferences WHERE key='catalog:next'").fetchone()
        if legacy:
            rows=[s for s in rows if s['id']!=legacy[0] or s['name']!='下一本']
        return sorted(rows,key=lambda s:ranks.get(s['id'],len(ranks)))
    @app.get('/api/shelves')
    def shelves():
        with store.db() as d:return ordered_shelves(d)
    @app.post('/api/shelves')
    def add_shelf(body:dict):
        if not body.get('name','').strip():raise HTTPException(400,'请填写书单名称')
        sid=uid();store.run('INSERT INTO shelves VALUES(?,?,?)',(sid,body['name'][:100],json.dumps(body.get('book_ids',[]))));return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.put('/api/shelves/order')
    def reorder_shelves(body:dict):
        ids=body.get('ids');expected=body.get('expected_ids')
        if any(not isinstance(items,list) or any(not isinstance(i,str) or not i for i in items) or len(items)!=len(set(items)) for items in [ids,expected]):raise HTTPException(400,'书单排序无效')
        if set(ids)!=set(expected):raise HTTPException(400,'排序必须包含全部书单，且不能重复')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if expected!=[s['id'] for s in ordered_shelves(d)]:raise HTTPException(409,'书单已更新，已重新载入，请再次排序')
            d.execute("INSERT OR REPLACE INTO preferences VALUES('shelf_order',?)",(json.dumps(ids),))
            return ordered_shelves(d)
    @app.patch('/api/shelves/{sid}/name')
    def rename_shelf(sid:str,body:dict):
        name=body.get('name')
        if not isinstance(name,str) or not 1<=len(name.strip())<=100:raise HTTPException(400,'请填写1至100个字符的书单名称')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            if not d.execute('SELECT id FROM shelves WHERE id=?',(sid,)).fetchone():raise HTTPException(404,'书单已不存在，请刷新后重试')
            d.execute('UPDATE shelves SET name=? WHERE id=?',(name.strip(),sid))
            row=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            return {**dict(row),'book_ids':json.loads(row['book_ids'])}
    @app.put('/api/shelves/{sid}')
    def change_shelf(sid:str,body:dict):
        ids=body.get('book_ids');name=body.get('name')
        if not isinstance(ids,list) or any(not isinstance(i,str) for i in ids) or not isinstance(name,str) or not name.strip():raise HTTPException(400,'书单内容无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');s=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not s:raise HTTPException(404,'书单不存在')
            current=json.loads(s['book_ids'])
            if len(ids)!=len(set(ids)) or set(ids)!=set(current):raise HTTPException(409,'书单内容已更新，请刷新后重试；新增图书请使用加入书单操作')
            d.execute('UPDATE shelves SET name=?,book_ids=? WHERE id=?',(name[:100],json.dumps(ids),sid))
        return {'ok':True}
    @app.put('/api/shelves/{sid}/books/order')
    def save_shelf_book_order(sid:str,body:dict):
        order=body.get('book_ids');expected=body.get('expected_ids')
        for ids in (order,expected):
            if not isinstance(ids,list) or any(not isinstance(i,str) or not i for i in ids) or len(set(ids))!=len(ids):
                raise HTTPException(400,'书单顺序无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            shelf=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not shelf:raise HTTPException(404,'书单不存在')
            current=json.loads(shelf['book_ids'])
            if current!=expected or set(order)!=set(current):raise HTTPException(409,'书单成员或顺序已更新，请载入最新顺序后再编辑。')
            hidden=d.execute('''SELECT j.key FROM json_each(?) j
                LEFT JOIN books b ON b.id=j.value LEFT JOIN removed_books r ON r.book_id=b.id
                WHERE b.id IS NULL OR r.book_id IS NOT NULL''',(shelf['book_ids'],))
            if any(order[r['key']]!=current[r['key']] for r in hidden):raise HTTPException(409,'部分图书已移出书库，请载入最新顺序后再编辑。')
            d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(order),sid))
            return {**dict(shelf),'book_ids':order}
    @app.post('/api/shelves/{sid}/move')
    def move_shelf_book(sid:str,body:dict):
        bid=body.get('book_id');direction=body.get('direction')
        if not isinstance(bid,str) or type(direction) is not int or direction not in [-1,1]:raise HTTPException(400,'排序操作无效')
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');s=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not s:raise HTTPException(404,'书单不存在')
            ids=json.loads(s['book_ids'])
            if bid not in ids:raise HTTPException(404,'图书已不在此书单中，请刷新后重试')
            i=ids.index(bid);j=i+direction
            if 0<=j<len(ids):
                ids[i],ids[j]=ids[j],ids[i]
                d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(ids),sid))
        return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.post('/api/shelves/{sid}/books')
    def add_shelf_books(sid:str,body:dict):
        ids=body.get('book_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or not i for i in ids):raise HTTPException(400,'请选择1至500本图书')
        ids=list(dict.fromkeys(ids))
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE');append_shelf_in_db(d,sid,ids)
        return store.one('SELECT * FROM shelves WHERE id=?',(sid,))
    @app.post('/api/shelves/{sid}/books/remove')
    def remove_shelf_books(sid:str,body:dict):
        ids=body.get('book_ids')
        if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or not i for i in ids):
            raise HTTPException(400,'请选择 1 至 500 本图书')
        selected=set(ids)
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            shelf=d.execute('SELECT * FROM shelves WHERE id=?',(sid,)).fetchone()
            if not shelf:raise HTTPException(404,'书单已不存在，请刷新后重试')
            try:current=json.loads(shelf['book_ids'])
            except (TypeError,ValueError):raise HTTPException(409,'书单记录格式异常，请检查备份')
            if not isinstance(current,list) or any(not isinstance(i,str) for i in current):
                raise HTTPException(409,'书单记录格式异常，请检查备份')
            remaining=[bid for bid in current if bid not in selected]
            if remaining!=current:d.execute('UPDATE shelves SET book_ids=? WHERE id=?',(json.dumps(remaining),sid))
            return {**dict(shelf),'book_ids':remaining}
    @app.delete('/api/shelves/{sid}')
    def remove_shelf(sid:str):store.run('DELETE FROM shelves WHERE id=?',(sid,));return {'ok':True}
    @app.get('/api/jobs')
    def jobs():return store.rows('SELECT * FROM jobs ORDER BY created DESC LIMIT 100')
    @app.get('/api/jobs/center')
    def job_center(archive_page:int=Query(1,ge=1),archive_size:int=Query(10,ge=1,le=50),include_archive:bool=False):
        from .job_center import center
        return center(store,archive_page,archive_size,include_archive)
    @app.get('/api/maintenance')
    def maintenance():
        return maintenance_settings(store)

    @app.patch('/api/maintenance')
    def update_maintenance(patch:MaintenancePatch):
        return maintenance_settings(store,patch)

    @app.get('/api/jobs/overview')
    def job_overview(active_page:int=Query(1,ge=1),active_size:int=Query(6,ge=1,le=50),
                     archive_page:int=Query(1,ge=1),archive_size:int=Query(10,ge=1,le=50),
                     include_archive:bool=False, include_attention:bool=False,
                     archive_status:str=Query('all',pattern='^(all|done|failed|cancelled)$'),
                     locate:str=Query('',max_length=128)):
        from .job_center import overview
        result=overview(store,active_page,active_size,archive_page,archive_size,include_archive,
                        archive_status,include_attention,locate)
        for page in (result['active'],result['archive']):
            for job in page['items']:
                scope=job.pop('directory_path',None)
                if scope:job['display_path']=display_path(scope)
                if scope and Path(scope) in roots and job['directory_name']==Path(scope).name:
                    job['directory_name']=Path(display_path(scope)).name or job['directory_name']
        return result

    @app.post('/api/jobs/uploads')
    def upload_report(batch:UploadSummary):
        try:return archive_upload(store,batch)
        except ValueError as error:raise HTTPException(422,str(error))

    @app.get('/api/jobs/{jid}/children')
    def job_children(jid:str,page:int=Query(1,ge=1),page_size:int=Query(20,ge=1,le=50)):
        from .job_center import children
        try:return children(store,jid,page,page_size)
        except ValueError as error:raise HTTPException(404,str(error))
    @app.post('/api/jobs')
    def add_job(body:dict):
        typ=body.get('type','ocr');v=None
        if typ not in ['ocr','scan','layout','covers']:raise HTTPException(400,'任务类型无效')
        if typ=='covers':return enqueue(store,'covers')
        if typ=='scan':
            directory=body.get('directory_id')
            strategy=body.get('strategy','incremental')
            if strategy not in ('incremental','full'):
                raise HTTPException(422,'扫描策略无效')
            if not roots:raise HTTPException(400,'请先点「添加 → 扫描文件夹」选择本机藏书位置。' if DESKTOP else '尚未授权 NAS 文档根目录，请先到飞牛应用设置中配置')
            if directory is not None and (not isinstance(directory,str) or not store.one('SELECT id FROM directories WHERE id=?',(directory,))):
                raise HTTPException(404,'扫描目录不存在，请刷新设置')
            if not store.one('SELECT id FROM directories LIMIT 1'):
                raise HTTPException(400,'请先在设置中添加文档目录')
            return enqueue(store,'scan',directory,strategy)
        if typ=='ocr':
            v=store.one('SELECT * FROM versions WHERE id=?',(body.get('version_id'),))
            if not v or v['format']!='pdf':raise HTTPException(400,'只有 PDF 可以文字识别')
            a=body.get('start_page') or 1;b=body.get('end_page') or v['pages']
            if type(a)!=int or type(b)!=int or not 1<=a<=b<=v['pages']:raise HTTPException(400,'页码范围无效')
        elif typ=='layout':
            v=store.one('SELECT * FROM versions WHERE id=?',(body.get('version_id'),))
            if not v:raise HTTPException(404,'版本不存在')
            from .structure import queue_layout
            queue_layout(store,v)
            job=store.one("SELECT id FROM jobs WHERE type='layout' AND version_id=? ORDER BY created DESC LIMIT 1",(v['id'],))
            return {'id':job['id'] if job else None}
        with store.db() as d:
            d.execute('BEGIN IMMEDIATE')
            active=d.execute("SELECT id FROM jobs WHERE type='ocr' AND status IN ('queued','running') AND cancel=0 AND version_id=? AND start_page<=? AND end_page>=?",(v['id'],a,b)).fetchone()
            if active:return {'id':active[0],'reused':True}
            jid=uid()
            d.execute('INSERT INTO jobs(id,type,version_id,start_page,end_page,total,created,updated) VALUES(?,?,?,?,?,?,?,?)',(jid,typ,v['id'],a,b,b-a+1,now(),now()))
            return {'id':jid}
    @app.post('/api/jobs/{jid}/{action}')
    def job_action(jid:str,action:str):
        j=store.one('SELECT * FROM jobs WHERE id=?',(jid,))
        if not j:raise HTTPException(404,'任务不存在')
        if action=='cancel':
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                db.execute("UPDATE jobs SET cancel=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated=? WHERE id=?",(now(),jid))
                if j['type']=='scan':db.execute("UPDATE jobs SET cancel=1,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,updated=? WHERE parent_id=? AND status IN ('queued','running')",(now(),jid))
        elif action in ('review','retry'):
            from .job_center import ATTENTION
            from .ingest import enqueue_in
            with store.db() as db:
                db.execute('BEGIN IMMEDIATE')
                current=db.execute('SELECT * FROM jobs WHERE id=?',(jid,)).fetchone()
                pending=db.execute(ATTENTION+'SELECT 1 FROM pending WHERE id=?',(jid,)).fetchone()
                if not current:raise HTTPException(404,'任务不存在')
                if action=='review':
                    if not pending:raise HTTPException(409,'该任务已处理或仍在运行')
                    db.execute('INSERT OR REPLACE INTO job_reviews VALUES(?,?)',(jid,now()))
                elif current['type'] in ('scan','covers') and (current['status'] in ('failed','cancelled') or pending):
                    if current['type']=='scan' and current['version_id'] and not db.execute(
                            'SELECT 1 FROM directories WHERE id=?',(current['version_id'],)).fetchone():
                        raise HTTPException(409,'原目录已移除，请重新添加目录后扫描')
                    option=db.execute('SELECT strategy FROM scan_options WHERE job_id=?',(jid,)).fetchone()
                    retry=enqueue_in(db,current['type'],current['version_id'],option[0] if option else 'incremental')
                    db.execute('INSERT OR REPLACE INTO job_reviews VALUES(?,?)',(jid,now()))
                    return {'ok':True,**retry}
                elif current['type'] in ('layout','ocr') and current['status'] in ('failed','cancelled'):
                    db.execute("UPDATE jobs SET cancel=0,status='queued',detail='',progress=CASE WHEN type='ocr' THEN progress ELSE 0 END,updated=? WHERE id=?",(now(),jid))
                    db.execute('DELETE FROM job_reviews WHERE job_id IN (?,?)',(jid,current['parent_id']))
                else:raise HTTPException(400,'当前状态不能执行此操作')
        else:raise HTTPException(400,'当前状态不能执行此操作')
        return {'ok':True}
    @app.post('/api/activity')
    def activity(body:dict):
        v=store.one('SELECT * FROM versions WHERE id=? AND book_id=?',(body.get('version_id'),body.get('book_id')))
        if not v:raise HTTPException(400,'阅读版本无效')
        try:a=dt(body['start']);b=dt(body['end'])
        except (ValueError,KeyError):raise HTTPException(400,'阅读时间格式无效')
        if not 0<(b-a).total_seconds()<=35 or b.timestamp()>time.time()+300:raise HTTPException(400,'单次确认时段应为 0–35 秒，且不能在未来')
        words=max(0,min(1000,int(body.get('words',0))))
        with store.db() as d:
            d.execute('INSERT OR IGNORE INTO intervals VALUES(?,?,?,?,?,?)',(body['id'],v['book_id'],v['id'],a.isoformat(),b.isoformat(),time.time_ns()))
            candidates=body.get('exposures',[])[:100]
            if words and body.get('anchor'):candidates=[*candidates,{'anchor':body['anchor'],'words':words}]
            for entry in candidates:
                count=max(0,min(1000,int(entry.get('words',0))))
                if count and entry.get('anchor'):d.execute('INSERT OR IGNORE INTO exposures VALUES(?,?,?,?,?)',(v['id'],str(entry['anchor'])[:1000],v['book_id'],count,b.isoformat()))
        return {'ok':True}
    @app.get('/api/statistics')
    def statistics(start:str|None=None,end:str|None=None,book_id:str|None=None,tz:str='Asia/Shanghai',lifetime:bool=False):
        try:
            start,end=reading_dates(store,start,end,tz,book_id,lifetime)
            if not lifetime and (date.fromisoformat(end)-date.fromisoformat(start)).days not in range(0,3661):raise ValueError()
            data=query_summary(store,start,end,tz,book_id)
        except (ValueError,KeyError):raise HTTPException(400,'日期或时区无效，单次查询最多十年')
        data['updated']=now();return data
    @app.get('/api/config')
    def config():return {'library_roots':[str(p) for p in roots],'library_display_roots':[display_path(p) for p in roots],'ocr_languages':os.getenv('OCR_LANGUAGES','chi_sim+eng'),'data_dir':str(store.root)}
    @app.get('/api/filesystem')
    def filesystem(path:str|None=None):
        if not path:return {'path':None,'parent':None,'directories':[{'path':str(p),'display_path':display_path(p),'name':display_path(p)} for p in roots if p.is_dir()]}
        p=directory_path(path);children=[]
        try:
            for c in sorted(p.iterdir(),key=lambda x:x.name.casefold()):
                if c.is_dir() and not c.name.startswith('.') and any(c.resolve().is_relative_to(r) for r in roots):children.append({'name':c.name,'path':str(c),'display_path':display_path(c)})
        except (OSError,RuntimeError):raise HTTPException(403,'无法打开此文件夹，请检查本机读取权限。' if DESKTOP else '无法浏览此目录，请检查飞牛目录授权')
        parent=str(p.parent) if any(p.parent.is_relative_to(r) for r in roots) else None
        return {'path':str(p),'display_path':display_path(p),'parent':parent,'directories':children}
    @app.get('/api/directories')
    def directories():
        from .job_center import last_scans
        with store.db() as db:
            last=last_scans(db)
            return [dict(directory_info(dict(r)),last_scan=last.get(r['id']))
                    for r in db.execute('SELECT * FROM directories ORDER BY created')]
    @app.post('/api/directories')
    def add_directory(body:dict):
        p=directory_path(body.get('path',''))
        shown=display_path(p)
        name=(str(body.get('name') or '').strip() or Path(shown).name or shown)[:100]
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            existing=db.execute('SELECT * FROM directories WHERE path=?',(str(p),)).fetchone()
            if existing:return {**directory_info(dict(existing)),'existing':True}
            did=uid()
            db.execute('INSERT INTO directories VALUES(?,?,?,?,?)',(did,str(p),name,bool(body.get('recursive',True)),now()))
            return directory_info(dict(db.execute('SELECT * FROM directories WHERE id=?',(did,)).fetchone()))
    @app.delete('/api/directories/{did}')
    def delete_directory(did:str):store.run('DELETE FROM directories WHERE id=?',(did,));return {'ok':True,'detail':'已移除扫描目录，原文件、图书记录与笔记均保留'}
    @app.get('/api/backup')
    def backup(items:str|None=None):return backup_export.snapshot(store,backup_export.parse_items(items))
    @app.get('/api/backup/download')
    def download_backup(request:Request,items:str|None=None,attempt:str|None=Query(None,pattern='^[a-f0-9]{32}$')):
        progress=backup_progress.begin(request.state.session_hash,attempt) if attempt else None
        return backup_export.download(store,progress,backup_export.parse_items(items))
    @app.get('/api/backup/download/status')
    def download_backup_status(request:Request,attempt:str=Query(pattern='^[a-f0-9]{32}$')):
        return backup_progress.status(request.state.session_hash,attempt)
    @app.post('/api/restore')
    def restore(body:dict,items:str|None=None):
        if body.get('schema')!=1 or not isinstance(body.get('tables'),dict):raise HTTPException(400,'不支持此备份格式')
        def source_available(version):
            try:check_indexed_source(store,version,roots)
            except VersionFileError:return False
            return True
        try:
            with store.db() as d:
                d.execute('BEGIN IMMEDIATE')
                result=library_backup.restore(d,body['tables'],source_available=source_available,items=items)
        except library_backup.IdentityConflict as error:raise HTTPException(409,str(error))
        except (ValueError,TypeError,KeyError,AttributeError,sqlite3.Error):raise HTTPException(400,'备份内容不完整，未导入；请检查文件')
        return {'ok':True,**result,'detail':'已合并恢复，相同原文件已复用；原书文件需保持在授权目录'}
    @app.post('/api/backup/duplicates/preview')
    def preview_backup_duplicates(body:dict):
        try:
            with store.db() as d:
                d.execute('BEGIN')
                return library_backup.repair_plan(d,body)[2]
        except ValueError as error:raise HTTPException(400,str(error))
    @app.post('/api/backup/duplicates/repair')
    def repair_backup_duplicates(body:dict):
        try:
            with store.db() as d:
                d.execute('BEGIN IMMEDIATE')
                books,versions,preview=library_backup.repair_plan(d,body)
                if body.get('plan')!=preview['plan']:raise HTTPException(409,'修复结果已变化，请重新检查后再试')
                library_backup.collapse(d,books,versions)
                if books:reconcile_wishlist(d)
                return {'ok':True,'merged':len(books),'needs_review':preview['needs_review']}
        except (ValueError,TypeError,sqlite3.Error):raise HTTPException(400,'未修改书库；请检查原始备份和书库数据')
    static=Path(__file__).resolve().parents[2]/'frontend'/'dist'
    if static.exists():
        app.mount('/assets',StaticFiles(directory=static/'assets'),name='assets')
        @app.get('/{path:path}')
        def frontend(path:str):
            if path.startswith('api/'):raise HTTPException(404,'接口不存在，请重新打开应用或检查版本')
            p=(static/path).resolve()
            if p.is_relative_to(static.resolve()) and p.is_file():return FileResponse(p)
            return FileResponse(static/'index.html')
    return app

app=create_app(start_worker=True)
