"""Export an authenticated library snapshot without holding it all in memory."""
import errno
import json
import logging
import tempfile
from threading import Lock
from time import monotonic
from urllib.parse import quote

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

from .backup import TABLES
from .covers import iter_backup_automatic_covers, iter_backup_manual_covers
from .storage import now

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


def _tables(db):
    for table in TABLES:
        yield table, map(dict, db.execute('SELECT * FROM ' + table))
    yield 'manual_covers', iter_backup_manual_covers(db)
    yield 'automatic_covers', iter_backup_automatic_covers(db)


def snapshot(store):
    """Keep the original JSON API and the schema used by restore."""
    with store.db() as db:
        db.execute('BEGIN')
        return {'schema': 1, 'created': now(), 'tables': {name: list(rows) for name, rows in _tables(db)}}


class _Attachment(StreamingResponse):
    def __init__(self, file, created, progress):
        self.file = file
        self.progress = progress
        self.size = file.tell()
        file.seek(0)
        day = created[:10]
        filename = quote(f'NAS书库备份-{day}.json')
        super().__init__(iter(lambda: file.read(256 * 1024), b''), media_type='application/json', headers={
            'Content-Disposition': f'attachment; filename="nas-reader-backup-{day}.json"; filename*=UTF-8\'\'{filename}',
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
                self.progress.set('failed', detail='备份下载中断。请检查网络；如果在飞牛 App 内打开，请改用系统浏览器重试。')
            self.file.close()


def download(store, progress=None):
    # Larger snapshots spill to a private, automatically removed file in the
    # persistent data directory. Finish the snapshot before network transfer so
    # a slow client cannot hold the read transaction open.
    file = None
    encode = json.JSONEncoder(ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode
    created = now()
    try:
        file = tempfile.SpooledTemporaryFile(max_size=1024 * 1024, mode='w+b', dir=store.root)
        with store.db() as db:
            db.execute('BEGIN')
            processed = 0
            if progress:
                total = sum(db.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0] for table in (*TABLES, 'manual_covers'))
                total += db.execute('SELECT COUNT(*) FROM automatic_covers WHERE revision IS NOT NULL AND jpeg IS NOT NULL').fetchone()[0]
                step = max(1, total // 80)
            file.write(b'{"schema":1,"created":' + encode(created).encode() + b',"tables":{')
            for index, (name, rows) in enumerate(_tables(db)):
                if index:
                    file.write(b',')
                file.write(encode(name).encode() + b':[')
                for row_index, row in enumerate(rows):
                    if row_index:
                        file.write(b',')
                    file.write(encode(row).encode())
                    processed += 1
                    if progress and processed % step == 0:
                        progress.set('preparing', min(79, 80 * processed // max(1, total)))
                file.write(b']')
            file.write(b'}}')
        response = _Attachment(file, created, progress)
        if progress:
            progress.set('sending', 80)
        return response
    except Exception as error:
        if file is not None:
            try:
                file.close()
            except OSError:
                log.exception('Could not close the temporary backup')
        log.exception('Could not prepare the backup')
        status = 500
        detail = '无法生成备份，请稍后重试；若持续失败，请查看 NAS 书库的运行日志。'
        if isinstance(error, OSError):
            if error.errno in (errno.ENOSPC, errno.EDQUOT):
                status, detail = 507, 'NAS 数据目录空间不足，无法生成备份。请释放空间后重试。'
            elif isinstance(error, PermissionError):
                detail = '无法写入 NAS 数据目录，请检查 NAS 书库的数据目录权限。'
        if progress:
            progress.set('failed', detail=detail)
        raise HTTPException(status, detail) from error
