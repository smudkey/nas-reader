import json
import errno
from contextlib import contextmanager
import pytest
from fastapi.testclient import TestClient
from app.release import VERSION

@pytest.fixture
def client(tmp_path):
 from app.main import create_app
 app=create_app(tmp_path/'data',[tmp_path/'library'],False)
 with TestClient(app,headers={'X-Requested-With':'NASReader'}) as c:
  token=(app.state.store.root/'setup-token.txt').read_text().strip()
  c.post('/api/auth/setup',json={'token':token,'password':'QA-Release-2026!'})
  yield c

def test_release_information_is_authenticated_and_never_invents_trust(client,monkeypatch,tmp_path):
 monkeypatch.setenv('READER_PACKAGE_INFO',str(tmp_path/'missing.json'))
 r=client.get('/api/about');assert r.status_code==200
 value=r.json();assert value['version']==VERSION and value['author']=='Dong Kuifeng'
 assert value['signature']=='unverified' and value['channel']=='candidate'
 assert set(value)=={'name','app_id','version','author','channel','signature'}
 with TestClient(client.app) as anonymous:assert anonymous.get('/api/about').status_code==401

def test_package_metadata_distinguishes_unsigned_candidate_from_signed_build(client,monkeypatch,tmp_path):
 path=tmp_path/'package-info.json';monkeypatch.setenv('READER_PACKAGE_INFO',str(path))
 for signature,channel in [('unsigned','candidate'),('developer-signed','release')]:
  path.write_text(json.dumps({'app_id':'nas-reader','version':VERSION,'signature':signature,'channel':channel}))
  value=client.get('/api/about').json();assert value['signature']==signature and value['channel']==channel
 path.write_text(json.dumps({'app_id':'other-app','version':VERSION,'signature':'developer-signed','channel':'release'}))
 assert client.get('/api/about').json()['signature']=='unverified'

def test_new_native_package_reports_signed_identity_and_keeps_mobile_session_compatible(monkeypatch,tmp_path):
 from app.main import create_app
 monkeypatch.setenv('READER_FNOS_APP_ID','dk-nas-reader')
 path=tmp_path/'package-info.json'
 monkeypatch.setenv('READER_PACKAGE_INFO',str(path))
 fields={'app_id':'dk-nas-reader','version':VERSION,'signature':'developer-signed','channel':'release'}
 path.write_text(json.dumps(fields))
 app=create_app(tmp_path/'data',[],False)
 with TestClient(app,headers={'X-Requested-With':'NASReader'}) as client:
  token=(app.state.store.root/'setup-token.txt').read_text().strip()
  response=client.post('/api/auth/setup',json={'token':token,'password':'QA-Release-2026!'})
  assert response.status_code==200
  value=client.get('/api/about').json()
  assert {key:value[key] for key in fields}==fields
  assert 'reader_session' in response.cookies
  session=client.cookies['reader_session']
  with TestClient(app,cookies={'reader_session':session}) as mobile_client:
   assert mobile_client.get('/api/about').status_code==200
  path.write_text(json.dumps({**fields,'app_id':'nas-reader'}))
  assert client.get('/api/about').json()['signature']=='unverified'
  assert client.post('/api/auth/logout').status_code==200
  assert client.get('/api/about').status_code==401

@pytest.mark.parametrize('bad',[{'fontSize':'large'},{'fontSize':1000},{'lineHeight':0},{'margin':-2},{'theme':'other'},{'font':'url(external)'},{'swipeToTurn':'false'},{'textWidth':999999},{'unknown':True}])
def test_invalid_preferences_cannot_break_the_reader_or_replace_saved_values(client,bad):
 assert client.patch('/api/preferences',json={'fontSize':24,'theme':'warm'}).status_code==200
 assert client.patch('/api/preferences',json=bad).status_code==400
 assert client.get('/api/preferences').json()=={'fontSize':24,'theme':'warm'}

def test_legacy_invalid_preferences_are_safely_filtered_on_read(client):
 client.app.state.store.run("INSERT OR REPLACE INTO preferences VALUES('reader',?)",(json.dumps({'fontSize':'broken','lineHeight':1.9,'swipeToTurn':False}),))
 assert client.get('/api/preferences').json()=={'lineHeight':1.9,'swipeToTurn':False}

def test_backup_download_is_a_private_json_attachment(client):
 with TestClient(client.app) as anonymous:
  assert anonymous.get('/api/backup/download').status_code==401
 result=client.get('/api/backup/download',headers={'Accept-Encoding':'gzip'}).raise_for_status()
 assert result.headers['content-type'].startswith('application/json')
 assert result.headers['content-disposition'].startswith('attachment;')
 assert '.json' in result.headers['content-disposition']
 assert result.headers['cache-control']=='no-store'
 assert int(result.headers['content-length'])==len(result.content)
 backup=result.json()
 assert backup['schema']==1
 assert not {'users','sessions'} & backup['tables'].keys()

def test_backup_download_reports_completion_only_to_its_session(client):
 attempt='a'*32
 status='/api/backup/download/status?attempt='+attempt
 assert client.get(status).raise_for_status().json()['state']=='waiting'
 client.get('/api/backup/download?attempt='+attempt).raise_for_status()
 assert client.get(status).raise_for_status().json()=={'state':'done','percent':100}
 with TestClient(client.app,headers={'X-Requested-With':'NASReader'}) as other:
  other.post('/api/auth/login',json={'password':'QA-Release-2026!'}).raise_for_status()
  assert other.get(status).raise_for_status().json()['state']=='waiting'

def test_backup_download_reports_disk_full_in_status(client,monkeypatch):
 from app import backup_export
 def full(*args,**kwargs):
  raise OSError(errno.ENOSPC,'fixture private disk path')
 monkeypatch.setattr(backup_export.tempfile,'SpooledTemporaryFile',full)
 attempt='b'*32
 result=client.get('/api/backup/download?attempt='+attempt)
 assert result.status_code==507
 status=client.get('/api/backup/download/status?attempt='+attempt).raise_for_status().json()
 assert status['state']=='failed'
 assert '空间不足' in status['detail']==result.json()['detail']
 assert 'private disk path' not in status['detail']

@pytest.mark.parametrize('path',['/api/backup','/api/backup/download'])
def test_backup_has_one_consistent_snapshot_during_concurrent_reading_writes(client,monkeypatch,path):
 response=client.post('/api/upload',files={'file':('snapshot.txt','Original snapshot content'.encode())});assert response.status_code==200
 book=response.json();store=client.app.state.store;original_db=store.db;inserted=False
 class Connection:
  def __init__(self,db):self.db=db
  def __getattr__(self,name):return getattr(self.db,name)
  def execute(self,sql,*args):
   nonlocal inserted
   if sql=='SELECT * FROM versions' and not inserted:
    inserted=True
    with original_db() as writer:
     writer.execute("UPDATE books SET title='New concurrent title' WHERE id=?",(book['id'],))
     writer.execute("INSERT INTO notes(id,book_id,kind,note) VALUES('concurrent-note',?,'book','New concurrent note')",(book['id'],))
   return self.db.execute(sql,*args)
 @contextmanager
 def instrumented():
  with original_db() as db:yield Connection(db)
 monkeypatch.setattr(store,'db',instrumented)
 tables=client.get(path).raise_for_status().json()['tables']
 assert inserted
 assert tables['books'][0]['title']=='snapshot'
 assert not any(n['id']=='concurrent-note' for n in tables['notes']), 'backup mixed records from two database snapshots'

def test_unknown_api_routes_never_return_the_spa_html(client):
 r=client.get('/api/not-a-real-endpoint');assert r.status_code==404
 assert r.headers['content-type'].startswith('application/json')
