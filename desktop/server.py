"""Private desktop host for the same application and worker used by fnOS."""
import hmac
import json
import os
from pathlib import Path
import socket
import sys
import threading

ROOT = Path(__file__).resolve().parent
DATA = Path.cwd()
sys.path[:0] = [str(ROOT), str(ROOT / 'packages'), str(ROOT / 'backend')]
os.environ.update(READER_DESKTOP='1', DATA_DIR=str(DATA), RUN_WORKER='1', LIBRARY_DIRS='', ALLOWED_HOSTS='', COOKIE_SECURE='0')
for name in list(os.environ):
    if name.startswith(('LIBRARY_HOST_ROOT_', 'READER_FNOS_', 'READER_PACKAGE_INFO')):
        del os.environ[name]

import uvicorn
from starlette.responses import PlainTextResponse
from app import covers, ocr_batches
import local_pdf
from app.main import app

folders = DATA / 'folders.json'
if folders.exists():
    app.state.roots.extend(Path(p) for p in json.loads(folders.read_text('utf8')) if Path(p).is_absolute())


def allow_folder(name):
    folder = Path(name).resolve(strict=True)
    if not folder.is_dir() or folder.is_relative_to(DATA) or DATA.is_relative_to(folder) or folder == Path(folder.anchor):
        raise ValueError('请选择本机的图书文件夹，不要选择磁盘根目录或应用数据目录。')
    if not any(folder.is_relative_to(r) for r in app.state.roots):
        temp = folders.with_suffix('.tmp')
        temp.write_text(json.dumps([str(p) for p in [*app.state.roots,folder]]), 'utf8')
        temp.replace(folders)
        app.state.roots.append(folder)
    return str(folder)


def run():
    config = json.loads(sys.stdin.readline())
    key = config['secret'].encode('ascii')
    if len(key) != 64:
        raise ValueError('Invalid launch context')
    local_pdf.node = config['node']
    covers.render_pdf_page = local_pdf.cover
    ocr_batches.recognize = local_pdf.recognize

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    port_file = DATA / 'port'
    try:
        port = int(port_file.read_text('ascii'))
        if not 1024 <= port <= 65535:
            raise ValueError()
        sock.bind(('127.0.0.1', port))
    except (OSError,ValueError):
        sock.bind(('127.0.0.1', 0))
    port = sock.getsockname()[1]
    port_file.write_text(str(port), 'ascii')
    host = f'127.0.0.1:{port}'

    @app.middleware('http')
    async def local_window(request, call_next):
        if request.headers.get('host') != host or not hmac.compare_digest(
                request.headers.get('x-reader-desktop','').encode(), key):
            return PlainTextResponse('Forbidden', status_code=403)
        return await call_next(request)

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                print('READY', port, flush=True)

    server = Server(uvicorn.Config(app, host='127.0.0.1', port=port, proxy_headers=False,
                                   access_log=False, loop='asyncio', http='h11', ws='none'))
    def control():
        try:
            for line in sys.stdin:
                try:
                    reply = {'path':allow_folder(json.loads(line)['folder'])}
                except (KeyError,ValueError,OSError) as exc:
                    reply = {'error':str(exc)}
                print('FOLDER',json.dumps(reply),flush=True)
        finally:
            server.should_exit = True
    threading.Thread(target=control, daemon=True).start()
    server.run(sockets=[sock])


if __name__ == '__main__':
    run()
