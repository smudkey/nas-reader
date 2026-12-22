import os,time,subprocess,shutil,threading,json,logging
from pathlib import Path
from .storage import Store,now
from .background_io import Budget, paced
from .maintenance import POLICIES, read_settings, schedule_due, window_open, ZONE


class WorkerStopping(Exception):
    pass

from .library import version_file, rebuild_missing_pages
from .ocr_batches import process_batch, recover, take_job

def process_one(store,roots,only_reading=False):
    with store.db() as d:
        if not d.execute("SELECT 1 FROM jobs WHERE status='queued' AND cancel=0 LIMIT 1").fetchone():
            return False
        d.execute('BEGIN IMMEDIATE')
        row=take_job(d,only_reading)
        if not row:return False
        job=dict(row);d.execute("UPDATE jobs SET status='running',updated=? WHERE id=?",(now(),job['id']))
    jid=job['id']
    def cancelled():return store.one('SELECT cancel FROM jobs WHERE id=?',(jid,))['cancel']
    try:
        if job['type']=='scan':
            from .ingest import run_scan
            run_scan(store,roots,job,cancelled)
        elif job['type']=='covers':
            from .ingest import run_cover_recovery
            run_cover_recovery(store,roots,job,cancelled)
        elif job['type']=='layout':
            from .structure import extract_layout, layout_source_key
            version=store.one('SELECT * FROM versions WHERE id=?',(job['version_id'],))
            if not version:raise ValueError('排版提取版本已不存在')
            source=version_file(store,version,roots)
            rebuild_missing_pages(store,version,source)
            sections=store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n',(version['id'],))
            last_report = 0
            def progress(count):
                nonlocal last_report
                tick = time.monotonic()
                if count == job['total'] or tick - last_report >= 1:
                    store.run('UPDATE jobs SET progress=?,updated=? WHERE id=?',(count,now(),jid))
                    last_report = tick
            last_cancel_check=None;cancel_requested=False
            def layout_cancelled():
                # Parser loops check frequently, but opening SQLite for each
                # HTML node/selector would stall low-powered NAS devices.
                nonlocal last_cancel_check,cancel_requested
                tick=time.monotonic()
                if last_cancel_check is None or tick-last_cancel_check>=.1:
                    last_cancel_check=tick;cancel_requested=cancelled()
                return cancel_requested
            # Revision 3 already has the source geometry and EPUB image
            # positions. Derive book statistics from it without decoding again.
            from .book_typography import collect_typography
            cached=store.one('SELECT value FROM layouts WHERE version_id=? AND source_hash IN (?,?)',
                             (version['id'],f"{version['hash']}:layout-3",f"{version['hash']}:layout-4"))
            layout=cached and cached['value']
            if not isinstance(layout,dict) or not isinstance(layout.get('sections'),dict):
                layout=extract_layout(source,version['format'],sections,layout_cancelled,progress)
            elif version['format']=='pdf':
                from .structure import supplement_pdf_visuals
                supplement_pdf_visuals(source,sections,layout,layout_cancelled)
            layout['typography']=collect_typography(sections,layout,version['format'],layout_cancelled)
            if not cancelled():
                store.run('INSERT OR REPLACE INTO layouts VALUES(?,?,?)',(version['id'],layout_source_key(version),json.dumps(layout,ensure_ascii=False)))
        elif job['type']=='ocr':
            process_batch(store,roots,job,cancelled)
            if cancelled():store.run("UPDATE jobs SET status='cancelled',updated=? WHERE id=?",(now(),jid))
            return True
        else:raise ValueError('任务类型无效')
        store.run('UPDATE jobs SET status=?,updated=? WHERE id=?',('cancelled' if cancelled() else 'done',now(),jid))
    except WorkerStopping:
        store.run("UPDATE jobs SET status=CASE WHEN cancel THEN 'cancelled' ELSE 'queued' END,updated=? WHERE id=?",(now(),jid))
    except Exception as e:store.run('UPDATE jobs SET status=?,detail=?,updated=? WHERE id=?',('cancelled' if cancelled() else 'failed','' if cancelled() else str(e)[:2000],now(),jid))
    return True

def data_version(db):
    return db.execute('PRAGMA data_version').fetchone()[0]


def wait_idle(db, stop, version, seconds, check):
    # Keep one WAL connection open, without an active read transaction.
    # data_version is a cheap change signal between the web and worker
    # containers, so a new job needn't wait for the full idle timeout.
    deadline=time.monotonic()+seconds
    while (remaining:=deadline-time.monotonic())>0:
        if stop.wait(min(check,remaining)) or data_version(db)!=version:
            break


def loop(store,roots,stop):
    from datetime import datetime
    from .covers import backfill_one
    from .discovery import index_batch
    next_cover=next_index=next_schedule=0
    with store.db() as watch:
        def boundary(budget,cancelled):
            nonlocal last_check
            tick=time.monotonic()
            if tick-last_check<1 and not stop.is_set():
                return
            while not stop.is_set():
                change=data_version(watch)
                current=read_settings(watch)
                if window_open(current):
                    budget.rate=POLICIES[current['io_mode']][0]*1024*1024
                    budget.reset()
                    last_check=time.monotonic()
                    return
                if cancelled():
                    return
                wait_idle(watch,stop,change,30,3)
            raise WorkerStopping()

        while not stop.is_set():
            version=data_version(watch)
            prefs=read_settings(watch)
            mode=prefs['io_mode']
            rate,idle,index_pause=POLICIES[mode]
            check={'eco':5,'balanced':2,'performance':1}[mode]
            if not window_open(prefs):
                wait_idle(watch,stop,version,30,check)
                continue
            tick=last_check=time.monotonic()
            if tick>=next_schedule:
                try:
                    schedule_due(store)
                except Exception:
                    logging.getLogger(__name__).exception('Scheduled scan could not be queued')
                next_schedule=tick+15
            budget=Budget(rate,stop)
            with paced(budget,boundary):
                worked=process_one(store,roots)
                generated=indexed=False
                if not worked and not stop.is_set() and tick>=next_cover:
                    try:
                        generated=backfill_one(store,roots)
                    except Exception:
                        logging.getLogger(__name__).exception('Cover backfill failed')
                    next_cover=time.monotonic()+(max(1,index_pause*3) if generated else idle)
                if not worked and not stop.is_set() and tick>=next_index and window_open(prefs):
                    try:
                        indexed=index_batch(store)
                        next_index=0
                    except Exception:
                        logging.getLogger(__name__).exception('Could not update the passage index')
                        next_index=time.monotonic()+60
                if worked or generated or indexed:
                    budget.charge()
                    if not worked:
                        stop.wait(index_pause if indexed else max(1,index_pause*3))
                    continue
            if prefs['next_scan']:
                until=(datetime.fromisoformat(prefs['next_scan'])-datetime.now(ZONE)).total_seconds()
                idle=min(idle,max(1,until,next_schedule-time.monotonic()))
            wait_idle(watch,stop,version,idle,check)


if __name__=='__main__':
    store=Store(os.getenv('DATA_DIR','./data'));roots=[Path(p).resolve() for p in os.getenv('LIBRARY_DIRS','/library').split(os.pathsep) if p]
    recover(store)
    loop(store,roots,threading.Event())
