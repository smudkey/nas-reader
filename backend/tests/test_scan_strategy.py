import os

from test_job_center import client


def register(client):
    root = client.app.state.roots[0]
    directory = client.post('/api/directories', json={'path': str(root)}).raise_for_status().json()
    return root, directory['id']


def submit(client, directory=None, strategy='incremental'):
    return client.post('/api/jobs', json={
        'type': 'scan', 'directory_id': directory, 'strategy': strategy,
    }).raise_for_status().json()


def run(client, jid):
    from app.worker import process_one
    store = client.app.state.store
    while store.one('SELECT status FROM jobs WHERE id=?', (jid,))['status'] == 'queued':
        assert process_one(store, client.app.state.roots)
    center = client.get('/api/jobs/center').raise_for_status().json()
    assert center['latest_scan']['id'] == jid
    return center['latest_scan']


def test_incremental_reuses_verified_file_after_reopening_and_full_rechecks(client, monkeypatch):
    from app import library
    from app.storage import Store
    root, directory = register(client)
    file = root / 'book.txt'
    file.write_bytes(b'First edition')
    original_sha = library.sha
    reads = []
    def tracked(path):
        reads.append(path)
        return original_sha(path)
    monkeypatch.setattr(library, 'sha', tracked)
    first = run(client, submit(client, directory)['id'])
    assert first['result']['hashed'] == 1 and first['result']['quick_skips'] == 0
    client.app.state.store = Store(client.app.state.store.root)
    second = run(client, submit(client, directory)['id'])
    assert second['strategy'] == 'incremental'
    assert second['result']['unchanged'] == second['result']['quick_skips'] == 1
    assert second['result']['hashed'] == 0 and reads == [file]
    full = run(client, submit(client, directory, 'full')['id'])
    assert full['strategy'] == 'full' and full['result']['hashed'] == 1
    assert full['result']['quick_skips'] == 0 and reads == [file, file]

    replacement = root / 'replacement.tmp'
    replacement.write_bytes(b'Later edition')
    previous = file.stat()
    os.utime(replacement, ns=(previous.st_atime_ns, previous.st_mtime_ns))
    replacement.replace(file)
    changed = run(client, submit(client, directory)['id'])
    assert changed['result']['added'] == changed['result']['hashed'] == 1
    old, new = client.app.state.store.rows('SELECT available FROM versions ORDER BY created')
    assert (old['available'], new['available']) == (False, True)


def test_file_changing_during_hash_is_reported_and_not_cached(client, monkeypatch):
    from app import library
    root, directory = register(client)
    book = root / 'changing.txt'
    book.write_bytes(b'Incomplete copy')
    real_sha = library.sha
    def changing(path):
        digest = real_sha(path)
        path.write_bytes(b'Finished copy, longer than before')
        return digest
    monkeypatch.setattr(library, 'sha', changing)
    first = run(client, submit(client, directory)['id'])
    assert first['result']['failed'] == 1
    assert not client.app.state.store.rows('SELECT id FROM versions')
    monkeypatch.setattr(library, 'sha', real_sha)
    recovery = run(client, submit(client, directory)['id'])
    assert recovery['result']['added'] == 1 and recovery['result']['quick_skips'] == 0


def test_full_scan_does_not_reuse_fast_request_and_retry_keeps_strategy(client):
    _, directory = register(client)
    fast = submit(client, directory)
    full = submit(client, None, 'full')
    assert fast['id'] != full['id'] and not full['reused']
    assert submit(client, directory, 'full')['id'] == full['id']
    assert submit(client, directory)['id'] in (fast['id'], full['id'])
    store = client.app.state.store
    store.run("UPDATE jobs SET status='running' WHERE id=?", (fast['id'],))
    center = client.get('/api/jobs/center').json()
    assert center['active_scan']['id'] == fast['id'] and center['latest_scan']['id'] == full['id']
    store.run("UPDATE jobs SET status='failed' WHERE id=?", (full['id'],))
    retry = client.post('/api/jobs/' + full['id'] + '/retry').raise_for_status().json()
    assert client.get('/api/jobs/center').json()['latest_scan']['strategy'] == 'full'
    assert retry['id'] != full['id']
    assert client.post('/api/jobs', json={'type':'scan','strategy':'refresh'}).status_code == 422


def test_duplicate_upload_reuses_original_storage_without_leaving_a_copy(client):
    payload={'file':('the-same.txt',b'Only one stored copy','text/plain')}
    original=client.post('/api/upload', files=payload).raise_for_status().json()
    duplicate=client.post('/api/upload', files=payload).raise_for_status().json()
    assert original['upload_outcome']=='added' and duplicate['upload_outcome']=='unchanged'
    assert duplicate['id']==original['id']
    folder=client.app.state.store.root/'uploads'
    assert [file.read_bytes() for file in folder.iterdir()]==[b'Only one stored copy']


def test_new_root_during_all_directory_scan_gets_its_own_job(client):
    root, original = register(client)
    current = submit(client)
    client.app.state.store.run("UPDATE jobs SET status='running' WHERE id=?", (current['id'],))
    assert submit(client, original)['id'] == current['id']
    later = root / 'new'
    later.mkdir()
    saved = client.post('/api/directories', json={'path': str(later)}).raise_for_status().json()
    task = submit(client, saved['id'])
    assert not task['reused'] and task['id'] != current['id']
    assert submit(client, saved['id'])['id'] == task['id']


def test_scan_progress_uses_entire_scope_from_first_import(client, monkeypatch):
    from app import ingest

    root, _ = register(client)
    nested = root / 'nested'
    nested.mkdir()
    for i in range(37):
        folder = root if i < 20 else nested
        (folder / f'{i}.TXT').write_text(f'Book {i}')
    (nested / 'ignore.jpg').write_bytes(b'not a book')
    (root / '.hidden.md').write_text('hidden')
    # Two configured directories can reach the same files.
    client.post('/api/directories', json={'path': str(nested)}).raise_for_status()
    job = submit(client)
    totals = []
    original = ingest.import_file

    def observe(*args, **kwargs):
        active = client.get('/api/jobs/overview').raise_for_status().json()['active']['items']
        scan = next(item for item in active if item['id'] == job['id'])
        assert scan['result']['phase'] == 'importing'
        totals.append(scan['total'])
        return original(*args, **kwargs)

    monkeypatch.setattr(ingest, 'import_file', observe)
    finished = run(client, job['id'])
    assert totals == [37] * 37
    assert finished['progress'] == finished['total'] == 37
    assert finished['result']['added'] == 37
    # Unchanged files still count towards work checked on the next scan.
    repeated = run(client, submit(client)['id'])
    assert repeated['progress'] == repeated['total'] == repeated['result']['unchanged'] == 37
