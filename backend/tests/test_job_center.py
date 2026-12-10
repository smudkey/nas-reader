import sqlite3

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter


@pytest.fixture
def client(tmp_path):
    from app.main import create_app
    library = tmp_path / 'library'
    library.mkdir()
    app = create_app(tmp_path / 'data', [library], False)
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as client:
        token = (app.state.store.root / 'setup-token.txt').read_text().strip()
        client.post('/api/auth/setup', json={'token': token, 'password': 'secure-job-test-password'}).raise_for_status()
        yield client


def add_job(store, jid, typ='scan', status='done', created='2026-12-08T01:00:00+00:00', parent=None):
    store.run('INSERT INTO jobs(id,type,status,created,updated,parent_id) VALUES(?,?,?,?,?,?)',
              (jid, typ, status, created, created, parent))


def test_legacy_job_migration_preserves_records_and_is_repeatable(tmp_path):
    from app.storage import Store
    with sqlite3.connect(tmp_path / 'reader.sqlite3') as db:
        db.execute("CREATE TABLE jobs(id TEXT PRIMARY KEY,type TEXT,version_id TEXT,start_page INTEGER,end_page INTEGER,status TEXT DEFAULT 'queued',progress INTEGER DEFAULT 0,total INTEGER DEFAULT 0,detail TEXT DEFAULT '',cancel INTEGER DEFAULT 0,created TEXT,updated TEXT)")
        db.execute("INSERT INTO jobs(id,type,status,detail) VALUES('legacy','layout','failed','keep reason')")
    store = Store(tmp_path)
    row = store.one("SELECT * FROM jobs WHERE id='legacy'")
    assert row['parent_id'] is None
    assert row['detail'] == 'keep reason' and row['status'] == 'failed'
    assert Store(tmp_path).one("SELECT count(*) AS n FROM jobs")['n'] == 1


def test_latest_scan_survives_more_than_one_hundred_children_and_archive_is_paged(client):
    store = client.app.state.store
    add_job(store, 'old-scan')
    add_job(store, 'latest', created='2026-12-08T02:00:00+00:00')
    for i in range(125):
        add_job(store, 'child-' + str(i), 'layout', 'failed' if i == 124 else 'done',
                '2026-12-08T03:00:00+00:00', 'latest')
    for i in range(22):
        add_job(store, 'old-layout-' + str(i), 'layout')
    add_job(store, 'independent-ocr', 'ocr', 'running')
    result = client.get('/api/jobs/center?include_archive=true&archive_size=10').json()
    assert result['latest_scan']['id'] == 'latest'
    assert result['latest_scan']['summary']['total'] == 125
    assert result['latest_scan']['summary']['failed'] == 1
    assert result['archive']['total'] == 24 and len(result['archive']['items']) == 10
    assert result['archive']['pages'] == 3 and result['active_archived'] == 1
    assert all(not job['parent_id'] and job['id'] != 'latest' for job in result['archive']['items'])
    final = client.get('/api/jobs/center?include_archive=true&archive_size=10&archive_page=999').json()
    assert final['archive']['page'] == 3 and len(final['archive']['items']) == 4
    assert client.get('/api/jobs/center').json()['archive']['items'] == []
    children = client.get('/api/jobs/latest/children?page=7&page_size=20').json()
    assert children['total'] == 125 and len(children['items']) == 5
    assert children['summary']['failed'] == 1
    assert client.get('/api/jobs/latest/children?page_size=1001').status_code == 422


def test_scan_layouts_belong_to_their_actual_scan_and_keep_book_names(client):
    from app.worker import process_one
    store = client.app.state.store
    library = client.app.state.roots[0]
    writer = PdfWriter(); writer.add_blank_page(width=600, height=800)
    writer.write(library / 'My original book.pdf')
    directory = client.post('/api/directories', json={'path': str(library), 'name': 'My NAS books'}).json()
    scan = client.post('/api/jobs', json={'type': 'scan', 'directory_id': directory['id']}).json()['id']
    # Directory creation may already queue a scan. Process in FIFO order.
    while store.one("SELECT status FROM jobs WHERE id=?", (scan,))['status'] == 'queued':
        assert process_one(store, [library])
    layouts = store.rows("SELECT * FROM jobs WHERE type='layout'")
    assert len(layouts) == 1 and layouts[0]['parent_id'] is not None
    parent = store.one('SELECT * FROM jobs WHERE id=?', (layouts[0]['parent_id'],))
    assert parent['type'] == 'scan'
    child = client.get('/api/jobs/' + parent['id'] + '/children').json()['items'][0]
    assert child['book_title'] == 'My original book'
    assert child['filename'] == 'My original book.pdf'


def test_cancelling_scan_cancels_only_its_unfinished_children(client):
    store = client.app.state.store
    add_job(store, 'scan', status='done')
    add_job(store, 'pending', 'layout', 'queued', parent='scan')
    add_job(store, 'processing', 'layout', 'running', parent='scan')
    add_job(store, 'finished', 'layout', 'done', parent='scan')
    add_job(store, 'other', 'layout', 'queued')
    assert client.post('/api/jobs/scan/cancel').status_code == 200
    assert store.one("SELECT status FROM jobs WHERE id='pending'")['status'] == 'cancelled'
    assert store.one("SELECT cancel FROM jobs WHERE id='processing'")['cancel'] == 1
    assert store.one("SELECT cancel,status FROM jobs WHERE id='finished'") == {'cancel': 0, 'status': 'done'}
    assert store.one("SELECT cancel,status FROM jobs WHERE id='other'") == {'cancel': 0, 'status': 'queued'}


def test_retrying_archived_scan_creates_a_new_scan_and_preserves_history(client):
    store = client.app.state.store
    add_job(store, 'historical', status='failed')
    add_job(store, 'recent', created='2026-12-08T02:00:00+00:00')
    response = client.post('/api/jobs/historical/retry')
    assert response.status_code == 200
    new_id = response.json()['id']
    assert new_id not in ('historical', 'recent')
    assert store.one("SELECT status FROM jobs WHERE id='historical'")['status'] == 'failed'
    assert client.get('/api/jobs/center').json()['latest_scan']['id'] == new_id


def test_center_auth_empty_state_and_missing_parent(client):
    assert client.get('/api/jobs/center').json()['latest_scan'] is None
    assert client.get('/api/jobs/no-such-job/children').status_code == 404
    client.post('/api/auth/logout')
    assert client.get('/api/jobs/center').status_code == 401


def test_layout_queued_during_scan_cancellation_cannot_escape_cancellation(client):
    import io
    from app.structure import queue_layout
    store = client.app.state.store
    writer = PdfWriter(); writer.add_blank_page(width=600, height=800)
    raw = io.BytesIO(); writer.write(raw)
    book = client.post('/api/upload', files={'file': ('cancellation.pdf', raw.getvalue(), 'application/pdf')}).json()
    version = store.one('SELECT * FROM versions WHERE id=?', (book['versions'][0]['id'],))
    store.run('DELETE FROM jobs')
    add_job(store, 'cancelled-scan', status='cancelled')
    store.run("UPDATE jobs SET cancel=1 WHERE id='cancelled-scan'")
    queue_layout(store, version, parent_id='cancelled-scan')
    children = store.rows("SELECT * FROM jobs WHERE parent_id='cancelled-scan'")
    assert len(children) == 1 and children[0]['status'] == 'cancelled' and children[0]['cancel'] == 1
