"""Read-only NAS import, scan results, and deduplicated task submission."""
import json
import os
import time
from pathlib import Path
from .release import DESKTOP
from .background_io import between_files

from .library import SUPPORTED, SourceChangedError, import_file, scan_signature
from .storage import now, uid
from .wishlist import reconcile_wishlist


def enqueue(store, kind, directory_id=None, strategy='incremental'):
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        return enqueue_in(db, kind, directory_id, strategy)


def enqueue_in(db, kind, directory_id=None, strategy='incremental'):
    # A running all-directory job may already have read its directory list.
    # Do not reuse it for a root registered after it started.
    active = db.execute("""SELECT j.id FROM jobs j LEFT JOIN scan_options s ON s.job_id=j.id
        WHERE j.type=? AND j.status IN ('queued','running') AND j.cancel=0
          AND (j.version_id IS ? OR j.version_id IS NULL AND EXISTS (
              SELECT 1 FROM directories d WHERE d.id=? AND (j.status='queued' OR d.created<=j.created)
          ))
          AND (?='incremental' OR s.strategy='full')
        ORDER BY j.created,j.rowid LIMIT 1""", (kind, directory_id, directory_id, strategy)).fetchone()
    if active:
        return {'id': active['id'], 'reused': True}
    jid, stamp = uid(), now()
    db.execute("""INSERT INTO jobs(id,type,version_id,created,updated)
        VALUES(?,?,?,?,?)""", (jid, kind, directory_id, stamp, stamp))
    if kind=='scan':
        db.execute('INSERT INTO scan_options VALUES(?,?)', (jid,strategy))
    return {'id': jid, 'reused': False}


class Report:
    def __init__(self, store, jid, phase):
        self.store, self.jid = store, jid
        self.result = dict(phase=phase, added=0, unchanged=0, relinked=0,
                           failed=0, skipped_directories=0, issues=[])
        self.save(progress=0, total=0)

    def save(self, *, phase=None, progress=None, total=None):
        if phase:
            self.result['phase'] = phase
        with self.store.db() as db:
            db.execute('INSERT OR REPLACE INTO import_reports VALUES(?,?)',
                       (self.jid, json.dumps(self.result, ensure_ascii=False)))
            db.execute("""UPDATE jobs SET progress=coalesce(?,progress),
                total=coalesce(?,total),updated=? WHERE id=?""",
                       (progress, total, now(), self.jid))

    def issue(self, name, reason):
        if len(self.result['issues']) < 20:
            self.result['issues'].append({'file': name[:250], 'reason': reason})


def run_scan(store, roots, job, cancelled):
    jid, directory = job['id'], job['version_id']
    report = Report(store, jid, 'discovering')
    options = store.one('SELECT strategy FROM scan_options WHERE job_id=?', (jid,))
    strategy = options['strategy'] if options else 'incremental'
    report.result.update(hashed=0,quick_skips=0)
    paths = {}
    additions = {}
    accessible = 0
    processed = 0
    def import_discovered():
        nonlocal processed
        from .worker import process_one
        last_report = 0.0
        for path, owner in paths.items():
            between_files(cancelled)
            if cancelled():
                return
            try:
                before=scan_signature(path)
                key=json.dumps(before,separators=(',',':'))
                # Only skip the actual current source. A duplicate in a
                # different directory might be needed to rebind a missing file.
                known=strategy=='incremental' and before[1]>0 and store.one(
                    """SELECT 1 FROM scan_file_state s JOIN versions v ON v.id=s.version_id
                       WHERE s.path=? AND s.signature=? AND v.path=s.path AND v.available=1 AND v.error=''""",
                    (str(path),key))
                if known and scan_signature(path)==before:
                    report.result['quick_skips'] += 1
                    outcome='unchanged'
                else:
                    _, outcome, vid=import_file(store,path,roots,parent_id=jid,report=True,expected_signature=before,force_hash=strategy=='full')
                    report.result['hashed'] += 1
                    if outcome!='failed' and before[1]>0:
                        store.run("""INSERT OR REPLACE INTO scan_file_state(version_id,path,signature)
                            SELECT id,path,? FROM versions WHERE id=? AND path=? AND available=1 AND error=''""",
                                  (key,vid,str(path)))
                report.result[outcome] += 1
                if outcome == 'added':
                    additions[owner] += 1
                if outcome == 'failed':
                    report.issue(path.name, '已记录文件，但无法解析正文，请检查原文件')
            except SourceChangedError:
                report.result['failed'] += 1
                report.issue(path.name, '文件仍在写入或已被替换，请稍后重新扫描')
            except (OSError, ValueError):
                report.result['failed'] += 1
                report.issue(path.name, '读取或导入失败，请检查原文件和权限')
            processed+=1
            if time.monotonic()-last_report>=.25:
                report.save(progress=processed)
                last_report=time.monotonic()
            # Yield to in-progress reading without changing the scan denominator.
            if processed % 16 == 0 and not cancelled():
                process_one(store, roots, only_reading=True)
        if processed % 16 and not cancelled():
            process_one(store, roots, only_reading=True)

    directories = store.rows('SELECT * FROM directories' + (' WHERE id=?' if directory else ''),
                             (directory,) if directory else ())
    try:
        if not directories:
            raise ValueError('没有可扫描的文档目录，请在设置中添加')
        # Discover once, deduplicating overlapping directories by resolved path.
        # Until discovery ends, only a lower bound is known, not a total.
        last_report = time.monotonic()
        for entry in directories:
            if cancelled():
                return
            name = entry['name']

            def unavailable(_error=None):
                report.result['skipped_directories'] += 1
                report.issue(name, '目录不可访问，请检查挂载和读取权限')

            try:
                root = Path(entry['path']).resolve()
                accessible_root = any(root.is_relative_to(r) for r in roots) and root.is_dir()
            except (OSError, RuntimeError):
                accessible_root = False
            if not accessible_root:
                unavailable()
                continue
            visited = False
            for folder, dirs, filenames in os.walk(root, followlinks=False, onerror=unavailable):
                if cancelled():
                    return
                if not visited:
                    visited = True
                    accessible += 1
                    additions[entry['id']] = 0
                dirs[:] = sorted(d for d in dirs if not d.startswith('.')) if entry['recursive'] else []
                for filename in sorted(filenames):
                    if time.monotonic() - last_report >= .5:
                        if cancelled():
                            return
                        report.result['discovered'] = len(paths)
                        report.save()
                        last_report = time.monotonic()
                    path = Path(folder, filename)
                    if not filename.startswith('.') and path.suffix.lower() in SUPPORTED:
                        try:
                            source = path.resolve()
                            if source.is_relative_to(root) and source.suffix.lower() in SUPPORTED and source.is_file() and source not in paths:
                                paths[source]=entry['id']
                        except (OSError, RuntimeError):
                            continue
        if not accessible:
            raise ValueError('没有可扫描的文件夹，请检查磁盘连接和本机读取权限。' if DESKTOP else '没有可访问的扫描目录，请检查 NAS 挂载与授权')
        if cancelled():
            return
        report.result['discovered'] = len(paths)
        report.save(phase='importing', total=len(paths))
        import_discovered()
        if not cancelled():
            with store.db() as db:
                db.execute('DELETE FROM scan_directories WHERE job_id=?',(jid,))
                db.executemany('INSERT INTO scan_directories VALUES(?,?,?)',
                               ((jid, key, count) for key,count in additions.items()))
    finally:
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE')
            reconcile_wishlist(db)
        report.save(phase='finished',progress=processed)


def run_cover_recovery(store, roots, job, cancelled):
    from .covers import generate_automatic_cover

    report = Report(store, job['id'], 'covers')
    candidates = {}
    with store.db() as db:
        for row in db.execute("""SELECT v.id,v.book_id,b.title FROM versions v JOIN books b ON b.id=v.book_id
            WHERE v.available=1 AND (v.format='epub' OR (v.format='pdf' AND v.pages>0))
              AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=b.id)
              AND NOT EXISTS (SELECT 1 FROM manual_covers WHERE book_id=b.id)
              AND NOT EXISTS (SELECT 1 FROM versions ready JOIN automatic_covers a ON a.version_id=ready.id
                              WHERE ready.book_id=b.id AND a.revision IS NOT NULL AND a.jpeg IS NOT NULL)
            ORDER BY b.created DESC,v.format,v.created,v.id"""):
            candidates.setdefault(row['book_id'], (row['title'], []))[1].append(row['id'])
    report.save(total=len(candidates))
    for index, (bid, (title, versions)) in enumerate(candidates.items(), 1):
        between_files(cancelled)
        if cancelled():
            break
        outcome = 'failed'
        for vid in versions:
            if cancelled():
                break
            version = store.one("""SELECT v.* FROM versions v WHERE v.id=? AND v.book_id=? AND v.available=1
                 AND NOT EXISTS (SELECT 1 FROM removed_books WHERE book_id=v.book_id)
                 AND NOT EXISTS (SELECT 1 FROM manual_covers WHERE book_id=v.book_id)
                 AND NOT EXISTS (SELECT 1 FROM versions ready JOIN automatic_covers a ON a.version_id=ready.id
                                 WHERE ready.book_id=v.book_id AND a.revision IS NOT NULL AND a.jpeg IS NOT NULL)""", (vid,bid))
            if not version:
                outcome = 'unchanged'
                continue
            revision, jpeg, retry = generate_automatic_cover(store, roots, version)
            if cancelled():
                break
            store.run("""INSERT INTO automatic_covers(version_id,revision,jpeg,retry_after)
                SELECT id,?,?,? FROM versions WHERE id=? AND book_id=? AND hash=? AND available=1
                ON CONFLICT(version_id) DO UPDATE SET revision=excluded.revision,jpeg=excluded.jpeg,
                retry_after=excluded.retry_after WHERE automatic_covers.revision IS NULL OR automatic_covers.jpeg IS NULL""",
                      (revision,jpeg,retry,vid,bid,version['hash']))
            if jpeg:
                outcome = 'added'
                break
        if cancelled():
            break
        report.result[outcome] += 1
        if outcome == 'failed':
            report.issue(title, '原书没有可提取的封面，或文件暂不可访问')
        report.save(progress=index)
    report.save(phase='finished')
