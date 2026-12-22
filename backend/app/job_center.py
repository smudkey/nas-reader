"""Bounded task views. Archiving changes visibility, never deletes job history."""
import json
from pathlib import Path

from pydantic import BaseModel, Field

from .storage import now, uid

STATUSES = ('queued', 'running', 'done', 'failed', 'cancelled')
ROOT_JOB = "(j.parent_id IS NULL OR NOT EXISTS(SELECT 1 FROM jobs p WHERE p.id=j.parent_id AND p.type='scan'))"
SELECT_JOB = """SELECT j.*,b.title AS book_title,v.path AS source_path,d.name AS directory_name,d.path AS directory_path,r.value AS report_json,s.strategy
FROM jobs j LEFT JOIN versions v ON v.id=j.version_id AND j.type<>'scan'
LEFT JOIN books b ON b.id=v.book_id LEFT JOIN directories d ON d.id=j.version_id AND j.type='scan'
LEFT JOIN import_reports r ON r.job_id=j.id LEFT JOIN scan_options s ON s.job_id=j.id """


def _jobs(db, where, args=(), tail='', with_scope=False):
    result = [dict(row) for row in db.execute(SELECT_JOB + 'WHERE ' + where + ' ' + tail, args)]
    for job in result:
        if not with_scope:
            job.pop('directory_path')
        source = job.pop('source_path')
        job['filename'] = Path(source).name if source else ''
        report = job.pop('report_json')
        if report:
            job['batch' if job['type']=='upload' else 'result'] = json.loads(report)
    return result


def _summaries(db, jobs):
    scans = {job['id']: job for job in jobs if job['type'] == 'scan'}
    if not scans:
        return
    for job in scans.values():
        job['summary'] = dict.fromkeys(('total', *STATUSES), 0)
    marks = ','.join('?' for _ in scans)
    for row in db.execute(f'SELECT parent_id,status,count(*) AS n FROM jobs WHERE parent_id IN ({marks}) GROUP BY parent_id,status', tuple(scans)):
        summary = scans[row['parent_id']]['summary']
        summary['total'] += row['n']
        if row['status'] in STATUSES:
            summary[row['status']] = row['n']


def _paging(total, page, size):
    pages = max(1, (total + size - 1) // size)
    return {'total': total, 'page': min(max(1, page), pages), 'pages': pages, 'page_size': size}


def center(store, archive_page=1, archive_size=10, include_archive=False):
    with store.db() as db:
        db.execute('BEGIN')
        latest = _jobs(db, "j.type='scan' AND " + ROOT_JOB, tail='ORDER BY j.created DESC,j.rowid DESC LIMIT 1')
        covers = _jobs(db, "j.type='covers' AND " + ROOT_JOB, tail='ORDER BY j.created DESC,j.rowid DESC LIMIT 1')
        latest_id = latest[0]['id'] if latest else ''
        running = _jobs(db,"j.type='scan' AND j.status='running' AND " + ROOT_JOB,
                        tail='ORDER BY j.created,j.rowid LIMIT 1')
        active_scan = running[0] if running and running[0]['id']!=latest_id else None
        exclusions = (latest_id, covers[0]['id'] if covers else '', active_scan['id'] if active_scan else '')
        condition = ROOT_JOB + ' AND j.id NOT IN (?,?,?)'
        total = db.execute('SELECT count(*) FROM jobs j WHERE ' + condition, exclusions).fetchone()[0]
        archive = _paging(total, archive_page, archive_size)
        archive['items'] = _jobs(db, condition, (*exclusions, archive_size, (archive['page'] - 1) * archive_size),
                                 'ORDER BY j.created DESC,j.rowid DESC LIMIT ? OFFSET ?') if include_archive else []
        _summaries(db, latest + ([active_scan] if active_scan else []) + archive['items'])
        active = db.execute("SELECT count(*) FROM jobs j WHERE " + condition + " AND (j.status IN ('queued','running') OR EXISTS(SELECT 1 FROM jobs c WHERE c.parent_id=j.id AND c.status IN ('queued','running')))", exclusions).fetchone()[0]
        return {'latest_scan': latest[0] if latest else None, 'active_scan':active_scan,
                'latest_cover':covers[0] if covers else None, 'archive': archive, 'active_archived': active}


class UploadIssue(BaseModel):
    file: str = Field(max_length=512)
    reason: str = Field(max_length=1200)


class UploadSummary(BaseModel):
    total: int = Field(ge=1, le=1000000)
    processed: int = Field(ge=1, le=1000000)
    added: int = Field(ge=0, le=1000000)
    reused: int = Field(ge=0, le=1000000)
    archives: int = Field(ge=0, le=1000000)
    review: int = Field(ge=0, le=1000000)
    issues: list[UploadIssue] = Field(max_length=20)


def archive_upload(store, batch):
    # File uploads are synchronous; store the browser batch once it has finished.
    if (batch.processed!=batch.total or batch.review>batch.total
            or batch.added+batch.reused+batch.archives>batch.total or len(batch.issues)>batch.review):
        raise ValueError('上传汇总与文件数量不一致')
    jid,stamp=uid(),now()
    with store.db() as db:
        db.execute("""INSERT INTO jobs(id,type,status,progress,total,created,updated)
                      VALUES(?, 'upload', 'done', ?, ?, ?, ?)""",
                   (jid,batch.processed,batch.total,stamp,stamp))
        db.execute('INSERT INTO import_reports VALUES(?,?)',
                   (jid,json.dumps(dict(batch.model_dump(),started=stamp),ensure_ascii=False)))
    return {'id':jid}


# A scan stays on the live list until the last child finishes. Group the
# small queue first so the UI never has to fetch the history to find live work.
LIVE = """WITH live AS (
    SELECT coalesce(p.id,q.id) AS root_id,max(q.status='running') AS running,
           min(q.created) AS queued_at
    FROM jobs q LEFT JOIN jobs p ON p.id=q.parent_id AND p.type='scan'
    WHERE q.status IN ('running','queued')
    GROUP BY coalesce(p.id,q.id)
) """


# Keep the attention count independent of pagination and avoid decoding
# historical upload and scan reports on every poll (see reports_with_issues).
ISSUES = """coalesce(json_extract(value,'$.review'),0)>0
    OR coalesce(json_extract(value,'$.failed'),0)>0
    OR coalesce(json_extract(value,'$.skipped_directories'),0)>0"""
ATTENTION = LIVE + """, problems AS (
    SELECT coalesce(p.id,j.id) AS id FROM jobs j
    LEFT JOIN jobs p ON p.id=j.parent_id AND p.type='scan'
    WHERE j.status='failed'
    UNION SELECT job_id FROM import_reports WHERE """ + ISSUES + """
), pending AS (
    SELECT j.id FROM problems x JOIN jobs j ON j.id=x.id
    WHERE j.status IN ('done','failed') AND j.id NOT IN (SELECT root_id FROM live)
    AND NOT EXISTS (SELECT 1 FROM job_reviews r WHERE r.job_id=j.id)
) """


def scan_states(db, size):
    # Include scopes on subsequent queue pages, even during child processing.
    pending = db.execute(LIVE + """
        SELECT version_id,id,pos FROM (
            SELECT j.version_id,j.id,j.type,row_number() OVER (
                ORDER BY l.running DESC,l.queued_at,l.root_id)-1 AS pos
            FROM live l JOIN jobs j ON j.id=l.root_id
        ) WHERE type='scan' ORDER BY pos""")
    return [dict(directory_id=r[0], id=r[1], page=r[2]//size+1) for r in pending]


def last_scans(db):
    # Old single-directory jobs also have an unambiguous result. Never
    # attribute an old all-directory total to each individual directory.
    return {r['directory_id']:dict(updated=r['updated'],added=r['added']) for r in db.execute("""
        WITH results AS (
          SELECT s.directory_id,j.updated,s.added FROM scan_directories s JOIN jobs j ON j.id=s.job_id
          WHERE j.status='done'
          UNION ALL SELECT j.version_id,j.updated,json_extract(r.value,'$.added')
          FROM jobs j LEFT JOIN import_reports r ON r.job_id=j.id
          WHERE j.type='scan' AND j.status='done' AND j.version_id IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM scan_directories s WHERE s.job_id=j.id)
        ), ranked AS (
          SELECT *,row_number() OVER(PARTITION BY directory_id ORDER BY updated DESC) AS rank FROM results
        ) SELECT * FROM ranked WHERE rank=1""")}


def background_status(db, search_index):
    from .maintenance import read_settings, window_open, POLICIES
    prefs=read_settings(db)
    # Use the same high-water mark as the indexer. A rowid can have gaps
    # after removals, so report an estimate, never an exact page count.
    indexed=last=0
    if search_index:
        indexed=db.execute('SELECT last FROM passage_cursor WHERE id=1').fetchone()[0]
        last=db.execute('SELECT coalesce(max(rowid),0) FROM pages').fetchone()[0]
    layout=db.execute("""SELECT count(*),sum(status='running') FROM jobs
        WHERE type='layout' AND status IN ('queued','running') AND cancel=0""").fetchone()
    return dict(mode=prefs['io_mode'],rate=POLICIES[prefs['io_mode']][0],
                start=prefs['window_start'],end=prefs['window_end'],paused=not window_open(prefs),
                index_percent=int(100*indexed/last) if last>indexed else None,
                layouts=layout[0],layout_running=bool(layout[1]))


def overview(store, active_page, active_size, archive_page, archive_size, include_archive,
             archive_status='all', include_attention=False, locate=''):
    with store.db() as db:
        db.execute('BEGIN')
        total, running = db.execute(LIVE + 'SELECT count(*),coalesce(sum(running),0) FROM live').fetchone()
        if locate:
            position = db.execute(LIVE + """
                SELECT pos FROM (
                    SELECT root_id, row_number() OVER (ORDER BY running DESC,queued_at,root_id)-1 AS pos
                    FROM live
                ) WHERE root_id=?""", (locate,)).fetchone()
            if position:
                active_page = position[0] // active_size + 1
        active = _paging(total, active_page, active_size)
        active.update(running=running, queued=total-running)
        ids = [r[0] for r in db.execute(LIVE + """
            SELECT root_id FROM live ORDER BY running DESC,queued_at,root_id LIMIT ? OFFSET ?
            """, (active_size, (active['page']-1)*active_size))]
        by_id = {row['id']: row for row in _jobs(db, 'j.id IN (SELECT value FROM json_each(?))',
                                                (json.dumps(ids),),with_scope=True)} if ids else {}
        active['items'] = [by_id[jid] for jid in ids]
        attention_count = db.execute(ATTENTION + 'SELECT count(*) FROM pending').fetchone()[0]
        args = ()
        if include_attention:
            source = ATTENTION + 'SELECT j.id FROM jobs j JOIN pending x ON j.id=x.id'
            count = attention_count
        else:
            source = LIVE + 'SELECT j.id FROM jobs j WHERE '+ROOT_JOB+' AND j.id NOT IN (SELECT root_id FROM live)'
            if archive_status != 'all':
                if archive_status not in ('done','cancelled','failed'):
                    raise ValueError('无效的任务状态')
                source += ' AND j.status=?'
                args = (archive_status,)
                count = db.execute('SELECT count(*) FROM ('+source+')',args).fetchone()[0]
            else:
                count = db.execute('SELECT count(*) FROM jobs j WHERE '+ROOT_JOB).fetchone()[0] - total
        archive = _paging(count, archive_page, archive_size)
        archive['items'] = []
        if (include_archive or include_attention) and count:
            history = source + ' ORDER BY j.updated DESC,j.rowid DESC LIMIT ? OFFSET ?'
            archive['items'] = _jobs(db, 'j.id IN ('+history+')',
                                     (*args,archive_size, (archive['page']-1)*archive_size),
                                     'ORDER BY j.updated DESC,j.rowid DESC',with_scope=True)
        _summaries(db, active['items'] + archive['items'])
        latest = db.execute("SELECT id FROM jobs WHERE type='scan' AND status='done' ORDER BY updated DESC,rowid DESC LIMIT 1").fetchone()
        return {'active': active, 'archive': archive, 'attention_count': attention_count,
                'background': background_status(db, store.search_index),
                'latest_scan_id': latest[0] if latest else None,
                'scans': scan_states(db,active_size) if total else []}


def children(store, jid, page=1, page_size=20):
    with store.db() as db:
        db.execute('BEGIN')
        parents = _jobs(db, "j.id=? AND j.type='scan'", (jid,))
        if not parents:
            raise ValueError('扫描任务不存在')
        _summaries(db, parents)
        summary = parents[0]['summary']
        result = _paging(summary['total'], page, page_size)
        result['summary'] = summary
        result['items'] = _jobs(db, 'j.parent_id=?', (jid, page_size, (result['page'] - 1) * page_size),
                                "ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END,j.created,j.rowid LIMIT ? OFFSET ?")
        return result
