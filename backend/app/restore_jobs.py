"""Session-scoped, two-step restore with a dry run on a disposable SQLite copy."""
import json
import os
import shutil
import sqlite3
import tempfile
import threading
from contextlib import closing
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from .release import DESKTOP, EXPORT_PREFIX
from . import backup
from .backup_export import write_snapshot, parse_items
from .library import check_indexed_source, VersionFileError
from .storage import now, uid


def routes(store, roots):
    router=APIRouter(prefix='/api/restore')
    lock=threading.Lock()
    jobs={}
    previous=store.root/'before-restore.json'

    def available(version):
        try:check_indexed_source(store,version,roots)
        except VersionFileError:return False
        return True

    def merge(db,tables,items):
        def count(table):return db.execute('SELECT count(*) FROM '+table).fetchone()[0]
        before={name:count(name) for name in ('books','notes','shelves','progress')}
        result=backup.restore(db,tables,source_available=available,items=items)
        result.update({key:count(key)-value for key,value in before.items()})
        result['books']+=result['repaired_books']
        result['reused']=len(tables.get('books', []))-result['books'] if 'catalog' in items.split(',') else 0
        return result

    def preview(tables,items):
        with tempfile.TemporaryDirectory(dir=store.root) as temp:
            with closing(sqlite3.connect(Path(temp)/'preview.sqlite3')) as copy:
                copy.row_factory=sqlite3.Row
                copy.execute('PRAGMA foreign_keys=ON')
                with store.db() as db:db.backup(copy)
                copy.execute('BEGIN IMMEDIATE')
                return merge(copy,tables,items)

    def apply(tables,expected,items):
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            with tempfile.NamedTemporaryFile(dir=store.root,delete=False) as file:
                path=Path(file.name)
                try:
                    write_snapshot(db,file,now())
                    file.flush()
                    os.fsync(file.fileno())
                except Exception:
                    file.close()
                    path.unlink(missing_ok=True)
                    raise
            try:
                result=merge(db,tables,items)
                if result!=expected:raise ValueError('书库已变化，请重新预检')
                path.replace(previous)
                return result
            finally:path.unlink(missing_ok=True)

    def expire(key):
        with lock:
            job=jobs.get(key)
            if job and job['status']['state'] not in ('checking','applying'):
                jobs.pop(key)['file'].close()

    def run(key,job,commit):
        try:
            job['file'].seek(0)
            data=json.load(job['file'])
            if not isinstance(data,dict) or data.get('schema')!=1:
                raise ValueError()
            tables=data.get('tables')
            if 'available' not in job:
                keys=backup.available(tables)
                job['available']={key:label for key,(label,_) in backup.GROUPS.items() if key in keys}
                # Drop the large legacy caches once, before subsequent previews.
                if 'pages' in tables or 'layouts' in tables:
                    tables.pop('pages',None)
                    tables.pop('layouts',None)
                    job['file'].seek(0)
                    job['file'].truncate()
                    job['file'].write(json.dumps(data,ensure_ascii=False,separators=(',',':')).encode())
                if not job['choose']:
                    job['items']=','.join(job['available'])
            items=job.get('items')
            if commit:
                result=apply(tables,job['plan'],items)
                status=dict(state='done',**result)
            elif items:
                result=preview(tables,items)
                job['plan']=result
                status=dict(state='ready',items=items,available=job['available'],**result)
            else:
                status=dict(state='choosing',available=job['available'])
        except backup.IdentityConflict as error:
            status=dict(state='failed',detail=str(error))
        except (OSError,sqlite3.OperationalError):
            status=dict(state='failed',detail='未能导入，请检查本机数据目录的可用空间、写入权限和数据库状态。' if DESKTOP else '未导入，请检查 NAS 数据目录的剩余空间、权限和数据库状态。')
        except Exception as error:
            reason='书库已变化，请重新预检。' if str(error)=='书库已变化，请重新预检' else '备份格式、内容或关联数据无效，未导入。'
            status=dict(state='failed',detail=reason)
        with lock:
            job['status']=status
            if status['state'] not in ('ready','choosing'):job['file'].close()
            if 'timer' in job:job['timer'].cancel()
            timer=threading.Timer(900,expire,args=(key,))
            timer.daemon=True
            job['timer']=timer
            timer.start()

    def get(request,attempt):
        key=(request.state.session_hash,attempt)
        if key not in jobs:raise HTTPException(404,'预检已过期，请重新选择备份文件。')
        return key,jobs[key]

    @router.post('/preview')
    def start(request:Request,file:UploadFile,tasks:BackgroundTasks,choose:bool=False):
        key=(request.state.session_hash,uid())
        with lock:
            if any(j['status']['state'] in ('checking','applying') for j in jobs.values()):
                raise HTTPException(409,'已有恢复任务正在处理，请稍后重试。')
            for old in list(jobs):
                if old[0]==key[0]:jobs.pop(old)['file'].close()
            job={'choose':choose,'file':tempfile.TemporaryFile(dir=store.root),'status':{'state':'checking'}}
            jobs[key]=job
        try:shutil.copyfileobj(file.file,job['file'],1024*1024)
        except OSError:
            with lock:jobs.pop(key)['file'].close()
            raise HTTPException(507,'无法保存备份，请检查可用空间。')
        tasks.add_task(run,key,job,False)
        return {'attempt':key[1]}

    @router.get('/snapshot')
    def has_snapshot():
        return {'available':previous.is_file()}

    @router.get('/previous')
    def previous_snapshot():
        if not previous.is_file():raise HTTPException(404,'暂无恢复前快照。')
        return FileResponse(previous,filename=f'{EXPORT_PREFIX}-before-restore.json')

    @router.get('/{attempt}')
    def status(request:Request,attempt:str):
        with lock:return get(request,attempt)[1]['status']

    @router.post('/{attempt}/select')
    def select(request:Request,attempt:str,items:str,tasks:BackgroundTasks):
        selected=parse_items(items)
        with lock:
            key,job=get(request,attempt)
            if job['status']['state'] not in ('choosing','ready'):
                raise HTTPException(409,'请等待备份检查完成。')
            if not selected <= job['available'].keys():
                raise HTTPException(400,'备份中没有所选项目。')
            if any(j['status']['state'] in ('checking','applying') for j in jobs.values()):
                raise HTTPException(409,'已有恢复任务正在处理，请稍后重试。')
            job.update(items=items,status={'state':'checking'})
        tasks.add_task(run,key,job,False)
        return {'state':'checking'}

    @router.post('/{attempt}/apply')
    def confirm(request:Request,attempt:str,tasks:BackgroundTasks):
        with lock:
            key,job=get(request,attempt)
            if job['status']['state']!='ready':raise HTTPException(409,'请先完成预检，不能重复提交。')
            if any(j['status']['state']=='applying' for j in jobs.values()):raise HTTPException(409,'另一项恢复正在执行。')
            job['status']={'state':'applying'}
        tasks.add_task(run,key,job,True)
        return {'state':'applying'}

    @router.delete('/{attempt}')
    def cancel(request:Request,attempt:str):
        with lock:
            key,job=get(request,attempt)
            if job['status']['state'] not in ('choosing','ready'):raise HTTPException(409,'当前任务不可取消。')
            jobs.pop(key)['file'].close()
        return {'ok':True}

    return router
