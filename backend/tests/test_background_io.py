from datetime import datetime
import io
import threading
import time

from pypdf import PdfWriter
from test_job_center import client

from app.background_io import Budget
from app.maintenance import window_open, ZONE


def test_window_defaults_and_partial_changes(client):
    def patch(data):
        return client.patch('/api/maintenance',json=data)
    initial=client.get('/api/maintenance').json()
    assert initial['io_mode']=='balanced' and window_open(initial)
    for invalid in [{'window_start':'01:00'}, {'window_start':'01:00','window_end':'01:00'},
                    {'window_start':'25:00','window_end':'01:00'},{'io_mode':'custom'}]:
        assert patch(invalid).status_code==422
    patch({'io_mode':'eco','window_start':'22:00','window_end':'06:00'}).raise_for_status()
    saved=patch({'reading_first':False,'daily':'01:15'}).json()
    assert saved['io_mode']=='eco'
    for hour in (0,5,6,12,21,22,23):
        assert window_open(saved,datetime(2026,1,1,hour,tzinfo=ZONE))==(hour>=22 or hour<6)
    day=patch({'window_start':'08:00','window_end':'16:00'}).json()
    assert window_open(day,datetime(2026,1,1,8,tzinfo=ZONE))
    assert not window_open(day,datetime(2026,1,1,16,tzinfo=ZONE))
    assert patch({'window_start':None,'window_end':None}).json()['daily']=='01:15'


def test_budget_accounts_for_cached_verification_and_physical_writes():
    class FakeStop:
        now=0
        def is_set(self):return False
        def wait(self,delay):self.now+=delay
    stop=FakeStop()
    mib=1024**2
    measured=0
    budget=Budget(8,stop,lambda:stop.now,lambda:measured)
    budget.charge(4*mib)
    assert stop.now==.5
    measured=8*mib
    budget.charge()
    assert stop.now==1
    unlimited=Budget(0,stop,lambda:stop.now,lambda:measured)
    unlimited.charge(128*mib)
    assert stop.now==1


def test_import_cover_and_layout_share_unchanged_source_check(client,monkeypatch):
    from app import library
    from app.worker import process_one
    real=library.sha
    checks=[]
    def count(path):
        checks.append(path)
        return real(path)
    monkeypatch.setattr(library,'sha',count)
    raw=io.BytesIO()
    writer=PdfWriter()
    writer.add_blank_page(width=400,height=600)
    writer.write(raw)
    client.post('/api/upload',files={'file':('demo.pdf',raw.getvalue())}).raise_for_status()
    status=client.get('/api/jobs/overview').json()['background']
    assert status['layouts']==1 and status['rate']==32
    assert process_one(client.app.state.store,client.app.state.roots)
    assert len(checks)==1
    assert client.get('/api/jobs/overview').json()['background']['layouts']==0


def test_closed_window_leaves_jobs_queued_then_wakes_on_policy_change(client,monkeypatch):
    from app import worker
    from app.maintenance import settings, MaintenancePatch
    store=client.app.state.store
    root=client.app.state.roots[0]
    (root/'sample.txt').write_text('Some text for the index', encoding='utf8')
    client.post('/api/directories',json={'path':str(root)}).raise_for_status()
    jid=client.post('/api/jobs',json={'type':'scan'}).json()['id']
    settings(store,MaintenancePatch(io_mode='performance',window_start='01:00',window_end='02:00'))
    monkeypatch.setattr(worker,'window_open',lambda prefs:not prefs['window_start'])
    waiting=threading.Event()
    real_wait=worker.wait_idle
    def wait(*args):
        waiting.set()
        return real_wait(*args)
    monkeypatch.setattr(worker,'wait_idle',wait)
    stop=threading.Event()
    t=threading.Thread(target=worker.loop,args=(store,[root],stop),daemon=True)
    t.start()
    try:
        assert waiting.wait(3)
        assert store.one("SELECT status FROM jobs WHERE id=?",(jid,))['status']=='queued'
        assert not store.one('SELECT id FROM books LIMIT 1')
        settings(store,MaintenancePatch(window_start=None,window_end=None))
        deadline=time.monotonic()+5
        while time.monotonic()<deadline:
            view=client.get('/api/jobs/overview').json()
            if view['latest_scan_id']==jid and view['background']['index_percent'] is None:
                break
            time.sleep(.05)
        else:
            raise AssertionError('The worker did not resume the queue and finish indexing')
        assert store.one('SELECT title FROM books')['title']=='sample'
    finally:
        stop.set()
        t.join(3)
        assert not t.is_alive()


def test_invalid_phone_bytes_never_reach_library(client):
    import base64
    import hashlib
    store=client.app.state.store
    body={'library':client.get('/api/mobile/identity').json()['library'],
          'filename':'mismatch.txt','size':4,'digest':hashlib.sha256(b'book').hexdigest()}
    def send(action,**extra):
        return client.post('/api/mobile/import',json={**body,'action':action,**extra})
    send('chunk',data=base64.b64encode(b'bad!').decode(),offset=0).raise_for_status()
    assert send('finish').status_code==422
    assert not store.one('SELECT id FROM books LIMIT 1')
    assert not list((store.root/'uploads').iterdir())
    assert send('start').json()['offset']==0
