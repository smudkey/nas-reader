from datetime import datetime, timedelta
import json

from test_job_center import client, add_job


def test_attention_across_pages_and_child_retry(client):
    store = client.app.state.store
    add_job(store,'scan')
    add_job(store,'child','layout','failed',parent='scan')
    add_job(store,'issue','covers')
    store.run('INSERT INTO import_reports VALUES(?,?)',('issue',json.dumps({'failed':2})))
    add_job(store,'bad','ocr','failed')
    add_job(store,'live','scan','running')
    add_job(store,'failed-child','layout','failed',parent='live')
    for i in range(14):
        add_job(store,str(i),'layout')
    def overview(**params):
        return client.get('/api/jobs/overview',params=params).raise_for_status().json()
    assert overview()['attention_count']==3
    assert overview(include_attention=True,archive_size=1,archive_page=3)['archive']['pages']==3
    assert overview(include_archive=True,archive_status='failed')['archive']['total']==1
    assert client.post('/api/jobs/live/review').status_code==409
    client.post('/api/jobs/scan/review').raise_for_status()
    assert overview()['attention_count']==2
    client.post('/api/jobs/child/retry').raise_for_status()
    store.run("UPDATE jobs SET status='failed' WHERE id='child'")
    assert overview()['attention_count']==3
    client.post('/api/jobs/issue/retry').raise_for_status()
    assert {j['id'] for j in overview(include_attention=True)['archive']['items']}=={'scan','bad'}
    assert overview(include_archive=True)['archive']['total']==17


def test_daily_scan_once_and_directory_counts(client):
    from app.maintenance import MaintenancePatch, schedule_due, settings, ZONE
    from app.worker import process_one
    store = client.app.state.store
    root = client.app.state.roots[0]
    for i in [1,2]:
        folder = root / str(i)
        folder.mkdir()
        for n in range(i):
            (folder/f'{i}-{n}.txt').write_text(f'Book {i}-{n}')
        client.post('/api/directories',json={'path':str(folder)}).raise_for_status()
    assert client.get('/api/maintenance').json()['daily'] is None
    assert client.patch('/api/maintenance',json={'daily':'24:06'}).status_code==422
    clock=datetime(2026,12,14,2,59,tzinfo=ZONE)
    settings(store,MaintenancePatch(daily='03:00'),clock)
    assert not schedule_due(store,clock)
    due=clock+timedelta(minutes=1)
    assert not schedule_due(store,due)['reused']
    assert not schedule_due(store,due)
    assert schedule_due(store,due+timedelta(days=2))['reused']
    assert process_one(store,[root])
    assert [d['last_scan']['added'] for d in client.get('/api/directories').json()]==[1,2]
    client.patch('/api/maintenance',json={'daily':None,'reading_first':False}).raise_for_status()
    assert not schedule_due(store,due+timedelta(days=5))
    assert not client.get('/api/maintenance').json()['reading_first']


def test_scan_on_later_queue_page_and_upload_acknowledgement(client):
    store = client.app.state.store
    for i in range(7):
        add_job(store, str(i), 'ocr', 'running')
    add_job(store, 'later', 'scan', 'queued')
    result = client.get('/api/jobs/overview').json()
    assert result['scans'] == [{'directory_id': None, 'id': 'later', 'page': 2}]
    assert result['latest_scan_id'] is None
    located = client.get('/api/jobs/overview?locate=6').json()['active']
    assert located['page']==2 and located['items'][0]['id']=='6'
    store.run("UPDATE jobs SET status='done' WHERE id='later'")
    assert client.get('/api/jobs/overview').json()['latest_scan_id']=='later'
    report = dict(total=1, processed=1, added=0, reused=0, archives=0, review=1,
                  issues=[dict(file='sample.pdf', reason='无法打开')])
    jid = client.post('/api/jobs/uploads', json=report).raise_for_status().json()['id']
    assert client.get('/api/jobs/overview').json()['attention_count']==1
    client.post(f'/api/jobs/{jid}/review').raise_for_status()
    result = client.get('/api/jobs/overview?include_archive=true').json()
    assert result['attention_count']==0
    assert {j['id'] for j in result['archive']['items']}=={jid,'later'}


def test_background_ocr_uses_saved_priority(client):
    from app.ocr_batches import take_job
    from app.storage import now
    store = client.app.state.store
    stamp = now()
    store.run("INSERT INTO books(id,title,status) VALUES ('book','book','reading')")
    store.run("INSERT INTO versions(id,book_id,format) VALUES ('version','book','pdf')")
    add_job(store,'older','ocr','queued',stamp)
    add_job(store,'reading','ocr','queued',stamp)
    store.run("UPDATE jobs SET version_id='version' WHERE id='reading'")
    with store.db() as db:
        assert take_job(db)['id']=='reading'
    client.patch('/api/maintenance',json={'reading_first':False}).raise_for_status()
    with store.db() as db:
        assert take_job(db)['id']=='older'
        assert take_job(db,only_reading=True) is None
