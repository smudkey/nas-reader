"""Export an authenticated library snapshot without holding it all in memory."""
import errno
import json
import logging
import tempfile
from threading import Lock, Timer
from time import monotonic
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from fastapi.responses import StreamingResponse

from .release import DESKTOP, EXPORT_PREFIX, PRODUCT_NAME
from .backup import ALL, GROUPS, selection
from .covers import iter_backup_automatic_covers, iter_backup_manual_covers
from .storage import now, uid

log = logging.getLogger(__name__)


class _Progress:
    def __init__(self):
        self.set('preparing', 0)

    def set(self, state, percent=None, detail=None):
        if percent is None:
            percent = self.record[1]['percent']
        value = {'state': state, 'percent': percent}
        if detail:
            value['detail'] = detail
        self.record = monotonic(), value


class DownloadProgress:
    """Short-lived download status scoped to the current login session."""
    def __init__(self):
        self.entries = {}
        self.lock = Lock()

    def begin(self, session, attempt):
        with self.lock:
            cutoff = monotonic() - 900
            self.entries = {key: value for key, value in self.entries.items() if value.record[0] >= cutoff}
            if len(self.entries) >= 128:
                del self.entries[min(self.entries, key=lambda key: self.entries[key].record[0])]
            progress = _Progress()
            self.entries[session, attempt] = progress
            return progress

    def status(self, session, attempt):
        with self.lock:
            progress = self.entries.get((session, attempt))
            if progress:
                return progress.record[1]
        return {'state': 'waiting', 'percent': 0}


def _references(db, groups):
    # Partial exports carry only identifiers for the affected books, not paths,
    # titles or other unselected catalog data.
    queries = {
        'notes': 'SELECT book_id FROM notes',
        'shelves': 'SELECT value FROM shelves, json_each(shelves.book_ids)',
        'progress': 'SELECT book_id FROM versions JOIN progress ON versions.id=progress.version_id',
        'wishlist': 'SELECT book_id FROM wishlist',
        'stats': 'SELECT book_id FROM intervals UNION SELECT book_id FROM exposures UNION SELECT book_id FROM reading_completions',
        'preferences': "SELECT substr(key,8) FROM preferences WHERE key LIKE 'reader:%'",
        'covers': 'SELECT book_id FROM manual_covers',
    }
    sql = ' UNION '.join(q for name, q in queries.items() if name in groups)
    if sql:
        for row in db.execute('SELECT id,book_id,hash FROM versions WHERE book_id IN (' + sql + ')'):
            yield dict(row)


def _tables(db, groups):
    if 'catalog' not in groups:
        yield 'book_refs', _references(db, groups)
    for name, (_, tables) in GROUPS.items():
        if name not in groups:
            continue
        if name == 'covers':
            yield 'manual_covers', iter_backup_manual_covers(db)
            yield 'automatic_covers', iter_backup_automatic_covers(db)
        else:
            for table in tables:
                rows = map(dict, db.execute('SELECT * FROM ' + table))
                if table == 'versions':
                    rows = (dict(row, derived='', text_pages=0) for row in rows)
                yield table, rows


def snapshot(store, groups=ALL):
    with store.db() as db:
        db.execute('BEGIN')
        return {'schema': 1, 'created': now(), 'tables': {name: list(rows) for name, rows in _tables(db, groups)}}


class _Attachment(StreamingResponse):
    def __init__(self, file, created, progress, release=None):
        self.release = release
        self.file = file
        self.progress = progress
        self.size = file.tell()
        file.seek(0)
        day = created[:10]
        title = PRODUCT_NAME.replace(' ', '')
        filename = quote(f'{title}备份-{day}.json')
        super().__init__(iter(lambda: file.read(256 * 1024), b''), media_type='application/json', headers={
            'Content-Disposition': f'attachment; filename="{EXPORT_PREFIX}-backup-{day}.json"; filename*=UTF-8\'\'{filename}',
            'Content-Length': str(self.size),
        })

    async def __call__(self, scope, receive, send):
        sent = 0
        complete = False

        async def report(message):
            nonlocal sent, complete
            await send(message)
            if message['type'] == 'http.response.body':
                sent += len(message.get('body', b''))
                if message.get('more_body'):
                    self.progress.set('sending', min(99, 80 + 20 * sent // self.size))
                elif sent == self.size:
                    complete = True
                    self.progress.set('done', 100)

        try:
            await super().__call__(scope, receive, report if self.progress else send)
        finally:
            if self.progress and not complete:
                self.progress.set('failed', detail='备份导出中断，请检查保存位置和可用空间后重试。' if DESKTOP else '备份下载中断。请检查网络；如果在飞牛 App 内打开，请改用系统浏览器重试。')
            if self.release:
                self.release()
            else:
                self.file.close()


def write_snapshot(db, file, created, progress=None, groups=ALL):
    encode = json.JSONEncoder(ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode
    processed = 0
    if progress:
        total = sum(db.execute('SELECT COUNT(*) FROM ' + t).fetchone()[0]
                    for name in groups for t in GROUPS[name][1] if t != 'automatic_covers')
        if 'covers' in groups:
            total += db.execute('SELECT COUNT(*) FROM automatic_covers WHERE revision IS NOT NULL AND jpeg IS NOT NULL').fetchone()[0]
        step = max(1, total // 80)
    file.write(b'{"schema":1,"created":' + encode(created).encode() + b',"tables":{')
    for index, (name, rows) in enumerate(_tables(db, groups)):
        if index:
            file.write(b',')
        file.write(encode(name).encode() + b':[')
        for row_index, row in enumerate(rows):
            if row_index:
                file.write(b',')
            file.write(encode(row).encode())
            if name == 'book_refs':
                continue
            processed += 1
            if progress and processed % step == 0:
                progress.set('preparing', min(79, 80 * processed // max(1, total)))
        file.write(b']')
    file.write(b'}}')


def _prepare(store, progress, groups):
    # Larger snapshots spill to a private, automatically removed file in the
    # persistent data directory. Finish the snapshot before network transfer so
    # a slow client cannot hold the read transaction open.
    file = None
    created = now()
    try:
        file = tempfile.SpooledTemporaryFile(max_size=1024 * 1024, mode='w+b', dir=store.root)
        with store.db() as db:
            db.execute('BEGIN')
            write_snapshot(db,file,created,progress,groups)
        file.flush()
        return file, created
    except Exception as error:
        if file is not None:
            try:
                file.close()
            except OSError:
                log.exception('Could not close the temporary backup')
        log.exception('Could not prepare the backup')
        status = 500
        detail = f'无法生成备份，请稍后重试；若持续失败，请查看 {PRODUCT_NAME}的运行日志。'
        if isinstance(error, OSError):
            if error.errno in (errno.ENOSPC, errno.EDQUOT):
                status, detail = 507, ('本机' if DESKTOP else 'NAS ') + '数据目录空间不足，无法生成备份。请释放空间后重试。'
            elif isinstance(error, PermissionError):
                detail = ('无法写入本机数据目录，请检查书香纳馆的数据目录权限。' if DESKTOP else '无法写入 NAS 数据目录，请检查 NAS 书库的数据目录权限。')
        if progress:
            progress.set('failed', detail=detail)
        raise HTTPException(status, detail) from error

def download(store, progress=None, groups=ALL):
    file, created = _prepare(store, progress, groups)
    if progress:
        progress.set('sending', 80)
    return _Attachment(file, created, progress)


def parse_items(items):
    try:
        return selection(items)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def routes(store):
    router = APIRouter(prefix='/api/backup')
    lock = Lock()
    jobs = {}

    @router.get('/items')
    def options():
        with store.db() as db:
            size = sum(db.execute('SELECT COALESCE(SUM(4*((length(jpeg)+2)/3)),0) FROM ' + table +
                                  ' WHERE revision IS NOT NULL').fetchone()[0] for table in GROUPS['covers'][1])
        return {'options': {key: label for key, (label, _) in GROUPS.items()}, 'coverBytes': size}

    def discard(key, job):
        with lock:
            if jobs.get(key) is job:
                jobs.pop(key)
                if job.get('file') and not job.get('sending'):
                    job['file'].close()

    def prepare(key, job, groups):
        try:
            file, created = _prepare(store, job['progress'], groups)
            with lock:
                job.update(file=file, created=created, size=file.tell())
                job['progress'].set('ready', 100)
        except HTTPException:
            pass  # _prepare already recorded the user-facing failure.
        finally:
            timer = Timer(900, discard, args=(key, job))
            timer.daemon = True
            timer.start()

    @router.post('/task')
    def start(request: Request, tasks: BackgroundTasks, items: str):
        groups = parse_items(items)
        key = request.state.session_hash
        with lock:
            if key in jobs:
                raise HTTPException(409, '已有备份，请先保存或关闭。')
            if len(jobs) >= 8 or any(j['progress'].record[1]['state'] == 'preparing' for j in jobs.values()):
                raise HTTPException(409, '已有备份正在处理，请稍后重试。')
            job = jobs[key] = {'id': uid(), 'progress': _Progress(), 'items': items.split(',')}
        tasks.add_task(prepare, key, job, groups)
        return {'id': job['id'], 'items': job['items'], 'state': 'preparing', 'percent': 0}

    @router.get('/task')
    def status(request: Request):
        with lock:
            job = jobs.get(request.state.session_hash)
            if not job:
                return {'state': 'idle'}
            return dict(job['progress'].record[1], id=job['id'], items=job['items'], size=job.get('size'))

    @router.delete('/task')
    def dismiss(request: Request, attempt: str):
        key = request.state.session_hash
        with lock:
            job = jobs.get(key)
            if not job or job['id'] != attempt:
                return {'ok': True}
            if job['progress'].record[1]['state'] == 'preparing':
                raise HTTPException(409, '备份仍在进行中')
        discard(key, job)
        return {'ok': True}

    @router.get('/task/file')
    def attachment(request: Request, attempt: str):
        key = request.state.session_hash
        with lock:
            job = jobs.get(key)
            if not job or job['id'] != attempt or 'file' not in job:
                raise HTTPException(404, '备份尚未完成或已过期，请重新生成。')
            if job.get('sending'):
                raise HTTPException(409, '备份正在下载')
            job['sending'] = True
            file = job['file']
            file.seek(0, 2)

        def release():
            with lock:
                job['sending'] = False
                if jobs.get(key) is not job:
                    file.close()

        return _Attachment(file, job['created'], None, release)

    return router
