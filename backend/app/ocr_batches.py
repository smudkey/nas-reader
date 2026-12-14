"""Checkpoint page text after each small batch. Publish a single derived PDF."""
import json
import shutil
import subprocess
import tempfile
import time
import os
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject

from .library import version_file
from .pdf_text_sync import fill_missing_pages, reusable_text
from .storage import now
from .structure import queue_layout

BATCH = 12


def recover(store):
    with store.db() as db:
        db.execute("""UPDATE jobs SET
            status=CASE WHEN cancel THEN 'cancelled' WHEN type IN ('ocr','layout','scan') THEN 'queued' ELSE 'failed' END,
            detail=CASE WHEN cancel THEN '' WHEN type='ocr' THEN '正在从上次识别位置继续'
                        WHEN type IN ('scan','layout') THEN '正在恢复中断的任务' ELSE '应用重启，任务可重试' END
            WHERE status='running'""")


def take_job(db, only_reading=False):
    # A recent reading position wins, but an old waiting job gets a turn
    # after five minutes. Use updated for rotation between batches.
    priority = db.execute('SELECT reading_first FROM maintenance WHERE id=1').fetchone()[0]
    if only_reading and not priority:
        return None
    extra = " AND j.type='ocr' AND b.status='reading'" if only_reading else ''
    return db.execute("""SELECT j.* FROM jobs j
        LEFT JOIN versions v ON v.id=j.version_id
        LEFT JOIN books b ON b.id=v.book_id
        LEFT JOIN progress p ON p.version_id=v.id
        WHERE j.status='queued' AND j.cancel=0"""+extra+"""
        ORDER BY CASE WHEN julianday(j.updated)<julianday('now','-5 minutes') THEN 0
            WHEN ? AND j.type='ocr' AND b.status='reading' THEN 1
            WHEN j.type='layout' AND b.status='reading' THEN 2 ELSE 3 END,
            CASE WHEN ? AND j.type='ocr' AND b.status='reading' THEN p.updated END DESC,
            j.updated,j.created,j.rowid LIMIT 1""",(priority,priority)).fetchone()


def recognize(source, target, pages, small, cancelled):
    exe=shutil.which('ocrmypdf')
    if not exe:
        raise RuntimeError('文字识别引擎尚未安装；请启动包含 OCRmyPDF 的 worker 容器')
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        original=source
        if not small:
            original=Path(temp)/'pages.pdf'
            with PdfReader(source) as pdf, PdfWriter() as writer:
                for n in pages:
                    writer.add_page(pdf.pages[n-1])
                writer.write(original)
        output=Path(temp)/'output.pdf'
        command=[exe,'--skip-text','--output-type','pdf','--jobs','1','-l',os.getenv('OCR_LANGUAGES','chi_sim+eng')]
        if small:
            command.extend(['--pages',','.join(map(str,pages))])
        with tempfile.TemporaryFile(dir=temp) as log:
            proc=subprocess.Popen([*command,str(original),str(output)],stdout=log,stderr=subprocess.STDOUT)
            while proc.poll() is None:
                if cancelled():
                    proc.terminate()
                    try:proc.wait(timeout=15)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait()
                    return []
                time.sleep(.4)
            if proc.returncode:
                log.seek(max(0,log.tell()-2000))
                raise RuntimeError('识别第 '+','.join(map(str,pages))+' 页失败：'+log.read().decode(errors='replace')[-1400:])
        with PdfReader(output) as pdf:
            result=[(n,f'原第 {n} 页',pdf.pages[n-1 if small else i].extract_text() or '') for i,n in enumerate(pages)]
        output.replace(target)
        return result


def assemble(source, directory, batches, destination, cancelled):
    # Preserve the source page identities, outlines, links and annotations.
    # Only replace rendering streams on the recognized pages.
    with PdfWriter(clone_from=source) as writer:
        for batch,pages in batches.items():
            if cancelled():return
            with PdfReader(directory/f'{batch}.pdf') as part:
                for i,n in enumerate(pages):
                    leaf=writer.pages[n-1]
                    for key in ('/Resources','/Contents','/MediaBox','/CropBox','/Rotate','/Group'):
                        if key in part.pages[i]:
                            leaf[NameObject(key)]=part.pages[i][key].clone(writer)
        writer.compress_identical_objects(remove_duplicates=False,remove_unreferenced=True)
        writer.write(destination)


def process_batch(store,roots,job,cancelled):
    jid,vid=job['id'],job['version_id']
    version=store.one('SELECT * FROM versions WHERE id=?',(vid,))
    if not version:raise ValueError('识别版本不存在')
    source=version_file(store,version,roots)
    first,last=job['start_page'] or 1,job['end_page'] or version['pages']
    directory=store.root/'derived'/('ocr-'+jid)
    small=version['pages']<=BATCH
    target=store.root/'derived'/(vid+'-'+jid+'.pdf')
    batches={r['batch']:json.loads(r['pages']) for r in store.rows('SELECT * FROM ocr_batches WHERE job_id=?',(jid,))}
    progress=store.one('SELECT position FROM progress WHERE version_id=?',(vid,))
    section=progress['position'].get('section') if progress and isinstance(progress['position'],dict) else None
    focus=section+1 if isinstance(section,int) and 0<=section<version['pages'] else first
    # Build the inventory once, then recheck only the next batch in case the
    # phone has synchronized text while this job was waiting.
    pages=[]
    with store.db() as db:
        if not batches and not db.execute('SELECT 1 FROM ocr_pending WHERE job_id=?',(jid,)).fetchone():
            ready={r[0]+1 for r in db.execute('SELECT n,text FROM pages WHERE version_id=? AND n BETWEEN ? AND ?',
                   (vid,first-1,last-1)) if reusable_text(r[1])}
            db.executemany('INSERT INTO ocr_pending VALUES(?,?)',
                           ((jid,page) for page in range(first,last+1) if page not in ready))
        while len(pages)<BATCH:
            candidates=db.execute("""SELECT q.page,p.text FROM ocr_pending q
                LEFT JOIN pages p ON p.version_id=? AND p.n=q.page-1
                WHERE q.job_id=? ORDER BY abs(q.page-?),q.page LIMIT ?""",(vid,jid,focus,BATCH)).fetchall()
            already=[(jid,r[0]) for r in candidates if reusable_text(r[1])]
            if already:
                db.executemany('DELETE FROM ocr_pending WHERE job_id=? AND page=?',already)
                continue
            pages=sorted(r[0] for r in candidates)
            break
    if pages:
        directory.mkdir(exist_ok=True)
        number=len(batches)
        changes=recognize(source,directory/f'{number}.pdf',pages,small,cancelled)
        if cancelled():return
        batches[number]=pages
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            fill_missing_pages(db,vid,changes)
            db.execute('INSERT INTO ocr_batches VALUES(?,?,?)',(jid,number,json.dumps(pages)))
            db.executemany('DELETE FROM ocr_pending WHERE job_id=? AND page=?',((jid,n) for n in pages))
            remains=db.execute('SELECT count(*) FROM ocr_pending WHERE job_id=?',(jid,)).fetchone()[0]
            db.execute("""UPDATE jobs SET progress=total-?,updated=?,detail='',
                status=CASE WHEN cancel THEN 'cancelled' WHEN ?>0 THEN 'queued' ELSE 'running' END WHERE id=?""",
                (remains,now(),remains,jid))
        if remains or cancelled():return
    if batches:
        if not small:assemble(source,directory,batches,directory/'complete.pdf',cancelled)
        if cancelled():return
        assembled=directory/'complete.pdf'
        if small:shutil.copyfile(directory/'0.pdf',assembled)
        assembled.replace(target)
        with store.db() as db:
            db.execute("UPDATE versions SET derived=?,error='' WHERE id=?",(str(target),vid))
        queue_layout(store,version,refresh=True)
    with store.db() as db:
        db.execute("UPDATE jobs SET status='done',progress=total,updated=?,detail='' WHERE id=?",(now(),jid))
        # Leave just the page numbers for readers polling the last batch.
        db.execute("""DELETE FROM ocr_batches WHERE job_id IN
            (SELECT id FROM jobs WHERE version_id=? AND type='ocr' AND status='done' AND id<>?)""",(vid,jid))
    if directory.is_dir():
        for batch in batches:(directory/f'{batch}.pdf').unlink(missing_ok=True)
        (directory/'complete.pdf').unlink(missing_ok=True)
        try:directory.rmdir()
        except OSError:pass
