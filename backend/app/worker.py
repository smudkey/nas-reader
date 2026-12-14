import os,time,subprocess,shutil,threading,json,logging
from pathlib import Path
from .storage import Store,now
from .library import version_file
from .ocr_batches import process_batch, recover, take_job

def process_one(store,roots,only_reading=False):
    with store.db() as d:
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
            sections=store.rows('SELECT n,title,text FROM pages WHERE version_id=? ORDER BY n',(version['id'],))
            def progress(count):store.run('UPDATE jobs SET progress=?,updated=? WHERE id=?',(count,now(),jid))
            last_cancel_check=None;cancel_requested=False
            def layout_cancelled():
                # Parser loops check frequently, but opening SQLite for each
                # HTML node/selector would stall low-powered NAS devices.
                nonlocal last_cancel_check,cancel_requested
                tick=time.monotonic()
                if last_cancel_check is None or tick-last_cancel_check>=.1:
                    last_cancel_check=tick;cancel_requested=cancelled()
                return cancel_requested
            layout=extract_layout(source,version['format'],sections,layout_cancelled,progress)
            if not cancelled():
                store.run('INSERT OR REPLACE INTO layouts VALUES(?,?,?)',(version['id'],layout_source_key(version),json.dumps(layout,ensure_ascii=False)))
        elif job['type']=='ocr':
            process_batch(store,roots,job,cancelled)
            if cancelled():store.run("UPDATE jobs SET status='cancelled',updated=? WHERE id=?",(now(),jid))
            return True
        else:raise ValueError('任务类型无效')
        store.run('UPDATE jobs SET status=?,updated=? WHERE id=?',('cancelled' if cancelled() else 'done',now(),jid))
    except Exception as e:store.run('UPDATE jobs SET status=?,detail=?,updated=? WHERE id=?',('cancelled' if cancelled() else 'failed','' if cancelled() else str(e)[:2000],now(),jid))
    return True

def loop(store,roots,stop):
    from .covers import backfill_one
    from .discovery import index_batch
    from .maintenance import schedule_due
    next_cover=next_index=next_schedule=0
    while not stop.is_set():
        if time.monotonic()>=next_schedule:
            try:
                schedule_due(store)
            except Exception:
                logging.getLogger(__name__).exception('Scheduled scan could not be queued')
            next_schedule=time.monotonic()+15
        if not process_one(store,roots):
            if not stop.is_set() and time.monotonic()>=next_cover:
                try:generated=backfill_one(store,roots)
                except Exception:
                    logging.getLogger(__name__).exception('Cover backfill failed')
                    generated=False
                next_cover=time.monotonic()+(1 if generated else 5)
            if not stop.is_set() and time.monotonic()>=next_index:
                try:
                    if index_batch(store):
                        stop.wait(.25)
                        continue
                    next_index=time.monotonic()+5
                except Exception:
                    logging.getLogger(__name__).exception('Could not update the passage index')
                    next_index=time.monotonic()+60
            stop.wait(1)

if __name__=='__main__':
    store=Store(os.getenv('DATA_DIR','./data'));roots=[Path(p).resolve() for p in os.getenv('LIBRARY_DIRS','/library').split(os.pathsep) if p]
    recover(store)
    loop(store,roots,threading.Event())
