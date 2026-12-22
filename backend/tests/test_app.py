import io
import json
import zipfile
import pytest
from fastapi.testclient import TestClient

@pytest.fixture
def client(tmp_path):
    from app.main import create_app
    app=create_app(tmp_path/'data',[tmp_path/'library'],False)
    with TestClient(app,headers={'X-Requested-With':'NASReader'}) as c:
        assert c.get('/api/books').status_code==401
        token=(tmp_path/'data'/'setup-token.txt').read_text().strip()
        assert c.post('/api/auth/setup',json={'token':token,'password':'a-secure-test-password'}).status_code==200
        yield c

def upload(client,name='示例.txt',text='第一章 开始\n\n这是一本用于测试的书。'):
    r=client.post('/api/upload',files={'file':(name,text.encode(),'text/plain')})
    assert r.status_code==200,r.text
    return r.json()

def test_removing_shelf_members_keeps_library_reading_data_and_other_shelves(client):
    first=upload(client)
    second=upload(client,'第二本.txt','不同的文件内容')
    bid,other=first['id'],second['id']
    version=first['versions'][0]['id']
    note=client.post('/api/notes',json={'book_id':bid,'version_id':version,'kind':'annotation','note':'保留这条笔记'}).raise_for_status().json()
    client.put('/api/progress/'+version,json={'section':0,'fraction':.5}).raise_for_status()
    shelf=client.post('/api/shelves',json={'name':'第一书单','book_ids':[bid,'missing-from-backup',other]}).raise_for_status().json()
    other_shelf=client.post('/api/shelves',json={'name':'第二书单','book_ids':[bid]}).raise_for_status().json()
    endpoint=f"/api/shelves/{shelf['id']}/books/remove"
    rejects=client.post(endpoint,json={'book_ids':[]})
    assert rejects.status_code==400
    for _ in range(2):
        edited=client.post(endpoint,json={'book_ids':[bid,'missing-from-backup']}).raise_for_status().json()
        assert edited['book_ids']==[other]
    saved={row['id']:row for row in client.get('/api/shelves').json()}
    assert saved[other_shelf['id']]['book_ids']==[bid]
    assert client.get('/api/books').json()['counts']['books']==2
    assert client.get('/api/versions/'+version+'/file').is_success
    assert client.get('/api/progress/'+version).json()['fraction']==.5
    assert client.get(f'/api/notes?book_id={bid}').json()[0]['id']==note['id']

def test_real_import_duplicates_archives_and_notes(client):
    b=upload(client)
    upload(client,'副本.txt')
    raw=io.BytesIO()
    with zipfile.ZipFile(raw,'w') as z:z.writestr('x.txt','hello')
    assert client.post('/api/upload',files={'file':('合集.zip',raw.getvalue(),'application/zip')}).status_code==200
    data=client.get('/api/books').json()
    assert data['counts']=={'books':1,'files':1,'archives':1}
    v=b['versions'][0]['id']
    assert '这是一本' in client.get(f'/api/versions/{v}/content').json()['sections'][0]['text']
    r=client.patch(f"/api/books/{b['id']}",json={'publisher':'测试出版社','year':2024,'print_pages':88,'favorite':True})
    assert r.json()['publisher']=='测试出版社'
    n=client.post('/api/notes',json={'book_id':b['id'],'version_id':v,'kind':'annotation','quote':'测试','note':'我的想法','anchor':{'section':0,'offset':10}}).json()
    assert client.patch('/api/notes/'+n['id'],json={'revision':0,'note':'冲突'}).status_code==409
    assert client.patch('/api/notes/'+n['id'],json={'revision':1,'note':'更新'}).status_code==200
    assert client.get('/api/notes').json()[0]['note']=='更新'
    assert client.put('/api/progress/'+v,json={'section':0,'fraction':.5}).status_code==200
    assert client.get('/api/progress/'+v).json()['fraction']==.5

def test_auth_origin_and_job_failure(client):
    assert client.post('/api/auth/setup',json={'token':'bad','password':'long-enough-password'}).status_code==409
    assert client.patch('/api/preferences',json={},headers={'Origin':'https://evil.example'}).status_code==403
    b=upload(client)
    assert client.post('/api/jobs',json={'type':'ocr','version_id':b['versions'][0]['id']}).status_code==400
    assert client.get('/api/backup').json()['schema']==1
    client.post('/api/auth/logout')
    assert client.get('/api/books').status_code==401
    assert client.post('/api/auth/login',json={'password':'wrong'}).status_code==401
    assert client.post('/api/auth/login',json={'password':'a-secure-test-password'}).status_code==200


def test_same_origin_browser_login_behind_host_rewriting_proxy(client):
    headers={'Host':'127.0.0.1:8765','Origin':'https://reader.example.com','Sec-Fetch-Site':'same-origin'}
    response=client.post('/api/auth/login',json={'password':'a-secure-test-password'},headers=headers)
    assert response.status_code==200,response.text
    assert client.patch('/api/preferences',json={'fontSize':24},headers=headers).status_code==200
    assert client.get('/api/preferences').json()['fontSize']==24


@pytest.mark.parametrize('address',['192.168.1.20:8765','[fd00::20]:8765'])
def test_direct_nas_ip_login_does_not_require_fetch_metadata(client,address):
    response=client.post('/api/auth/login',json={'password':'a-secure-test-password'},headers={'Host':address,'Origin':'http://'+address})
    assert response.status_code==200,response.text


@pytest.mark.parametrize('metadata',[{}, {'Sec-Fetch-Site':'cross-site'}, {'Sec-Fetch-Site':'same-site'}, {'Sec-Fetch-Site':'none'}])
def test_proxy_headers_cannot_authorize_foreign_origin(client,metadata):
    headers={'Origin':'https://unrelated.example','X-Forwarded-Host':'unrelated.example','Forwarded':'host=unrelated.example;proto=https',**metadata}
    assert client.post('/api/auth/login',json={'password':'a-secure-test-password'},headers=headers).status_code==403
    assert client.patch('/api/preferences',json={'fontSize':39},headers=headers).status_code==403
    assert client.get('/api/preferences').json().get('fontSize')!=39


def test_same_origin_metadata_still_requires_application_header_and_real_web_origin(client):
    for origin in ['https://reader.example.com','null']:
        response=client.post('/api/auth/login',json={'password':'a-secure-test-password'},headers={'Origin':origin,'Sec-Fetch-Site':'same-origin','X-Requested-With':''})
        assert response.status_code==403
    assert client.post('/api/auth/login',json={'password':'a-secure-test-password'},headers={'Origin':'null','Sec-Fetch-Site':'same-origin'}).status_code==403

def test_progress_completes_book_only_when_the_reader_confirms_the_end(client):
    book=upload(client,'完成状态.txt','第一章 正文结束。')
    vid=book['versions'][0]['id'];bid=book['id'];path=f'/api/progress/{vid}'
    status=lambda:client.get(f'/api/books/{bid}').json()['status']
    assert status()=='to_read'
    outcome=client.put(path,json={'section':0,'mode':'text','fraction':1}).raise_for_status()
    assert status()=='reading'  # a page estimate alone is not proof
    client.put(path,json={'section':0,'mode':'text','fraction':1,'completed':'true'}).raise_for_status()
    assert status()=='reading'
    client.put(path,json={'section':0,'mode':'text','fraction':1,'completed':True}).raise_for_status()
    assert status()=='finished'
    client.put(path,json={'section':0,'fraction':.2}).raise_for_status()
    assert status()=='finished' and client.get(path).json()['fraction']==.2


def test_event_idempotence_exposure_and_shelf(client):
    b=upload(client);v=b['versions'][0]['id']
    e={'id':'same-event','book_id':b['id'],'version_id':v,'start':'2026-12-07T10:00:00+00:00','end':'2026-12-07T10:00:15+00:00','anchor':'s0:p0','words':12}
    assert client.post('/api/activity',json=e).status_code==200
    assert client.post('/api/activity',json=e).status_code==200
    s=client.get('/api/statistics?start=2026-12-07&end=2026-12-07').json()
    assert s['seconds']==15
    assert s['words']==12
    shelf=client.post('/api/shelves',json={'name':'入门','book_ids':[b['id']]}).json()
    assert client.get('/api/shelves').json()[0]['book_ids']==[b['id']]
    assert client.delete('/api/shelves/'+shelf['id']).status_code==200


def test_shelf_names_can_change_without_overwriting_new_members(client):
    a=upload(client,'原有.txt','原有图书');b=upload(client,'新增.txt','新增图书')
    shelf=client.post('/api/shelves',json={'name':'旧名字','book_ids':[a['id']]}).json()
    client.post('/api/shelves/'+shelf['id']+'/books',json={'book_ids':[b['id']]})
    response=client.patch('/api/shelves/'+shelf['id']+'/name',json={'name':'  新名字  ','book_ids':[]})
    assert response.status_code==200,response.text
    assert response.json()=={**shelf,'name':'新名字','book_ids':[a['id'],b['id']]}
    assert client.get('/api/shelves').json()==[response.json()]


@pytest.mark.parametrize('name',['', '   ', None, 42, '长'*101])
def test_shelf_rename_rejects_invalid_name_without_mutating(client,name):
    shelf=client.post('/api/shelves',json={'name':'保留名字'}).json()
    assert client.patch('/api/shelves/'+shelf['id']+'/name',json={'name':name}).status_code==400
    assert client.get('/api/shelves').json()==[shelf]


def test_shelf_rename_reports_removed_shelf(client):
    assert client.patch('/api/shelves/missing/name',json={'name':'新名字'}).status_code==404


def test_shelf_order_is_saved_and_new_shelves_append(client):
    shelves=[client.post('/api/shelves',json={'name':name}).json() for name in ['甲','乙','丙']]
    ids=[s['id'] for s in shelves]
    response=client.put('/api/shelves/order',json={'expected_ids':ids,'ids':[ids[2],ids[0],ids[1]]})
    assert response.status_code==200,response.text
    assert [s['name'] for s in response.json()]==['丙','甲','乙']
    client.post('/api/shelves',json={'name':'丁'})
    assert [s['name'] for s in client.get('/api/shelves').json()]==['丙','甲','乙','丁']
    client.delete('/api/shelves/'+ids[0])
    assert [s['name'] for s in client.get('/api/shelves').json()]==['丙','乙','丁']
    # A new application instance reads the same persisted order.
    from app.main import create_app
    with TestClient(create_app(client.app.state.store.root,[],False),headers={'X-Requested-With':'NASReader'}) as reopened:
        reopened.post('/api/auth/login',json={'password':'a-secure-test-password'})
        assert [s['name'] for s in reopened.get('/api/shelves').json()]==['丙','乙','丁']


def test_stale_shelf_order_cannot_erase_concurrent_addition_or_order(client):
    a,b=[client.post('/api/shelves',json={'name':name}).json()['id'] for name in ['甲','乙']]
    snapshot=[a,b]
    added=client.post('/api/shelves',json={'name':'丙'}).json()['id']
    assert client.put('/api/shelves/order',json={'expected_ids':snapshot,'ids':[b,a]}).status_code==409
    assert [s['id'] for s in client.get('/api/shelves').json()]==[a,b,added]
    assert client.put('/api/shelves/order',json={'expected_ids':[a,b,added],'ids':[added,b,a]}).status_code==200
    assert client.put('/api/shelves/order',json={'expected_ids':[a,b,added],'ids':[b,a,added]}).status_code==409
    assert [s['id'] for s in client.get('/api/shelves').json()]==[added,b,a]


@pytest.mark.parametrize('body',[{}, {'ids':'invalid','expected_ids':[]}, {'ids':[],'expected_ids':[]}, {'ids':['a','a'],'expected_ids':['a','b']}, {'ids':['missing'],'expected_ids':['a']}, {'ids':[42],'expected_ids':['a']}])
def test_invalid_shelf_order_does_not_change_shelves(client,body):
    shelf=client.post('/api/shelves',json={'name':'保留书单'}).json()
    assert client.put('/api/shelves/order',json=body).status_code in [400,409]
    assert client.get('/api/shelves').json()==[shelf]

def test_persistence(tmp_path):
    from app.main import create_app
    path=tmp_path/'persistent'
    with TestClient(create_app(path,[],False),headers={'X-Requested-With':'NASReader'}) as c:
        c.post('/api/auth/setup',json={'token':(path/'setup-token.txt').read_text(),'password':'a-secure-test-password'})
        upload(c)
    with TestClient(create_app(path,[],False),headers={'X-Requested-With':'NASReader'}) as c:
        c.post('/api/auth/login',json={'password':'a-secure-test-password'})
        assert c.get('/api/books').json()['counts']['books']==1

def test_local_initialization_is_only_available_to_direct_loopback(tmp_path):
    from app.main import create_app
    app=create_app(tmp_path/'local-setup',[],False)
    with TestClient(app,base_url='http://127.0.0.1',client=('127.0.0.1',1234),headers={'X-Requested-With':'NASReader'}) as c:
        r=c.get('/api/auth/local-setup-code')
        assert r.status_code==200
        token=r.json()['token']
        assert token
        assert c.get('/api/auth/local-setup-code',headers={'X-Forwarded-For':'192.168.1.9'}).status_code==403
        assert c.post('/api/auth/setup',json={'token':token,'password':'a-secure-local-password'}).status_code==200
        assert c.get('/api/auth/local-setup-code').status_code==409
    with TestClient(app,base_url='http://nas.local',client=('192.168.1.9',1234)) as c:
        assert c.get('/api/auth/local-setup-code').status_code==403

def test_document_directories_persist_and_respect_mount_boundary(client,tmp_path):
    root=tmp_path/'library';docs=root/'文档';docs.mkdir(parents=True)
    (docs/'读书笔记.txt').write_text('第一章\n这是扫描目录中的书。',encoding='utf-8')
    outside=tmp_path/'private';outside.mkdir()
    assert client.post('/api/directories',json={'path':str(outside),'name':'越界'}).status_code==403
    children=client.get('/api/filesystem',params={'path':str(root)}).json()
    assert any(p['name']=='文档' for p in children['directories'])
    added=client.post('/api/directories',json={'path':str(docs),'name':'我的文档','recursive':True})
    assert added.status_code==200
    directory=added.json()
    assert client.get('/api/directories').json()[0]['path']==str(docs.resolve())
    scan=client.post('/api/jobs',json={'type':'scan','directory_id':directory['id']})
    assert scan.status_code==200
    from app.worker import process_one
    assert process_one(client.app.state.store,[root])
    assert client.get('/api/books').json()['counts']['books']==1
    assert client.delete('/api/directories/'+directory['id']).status_code==200
    assert (docs/'读书笔记.txt').exists()
    assert client.get('/api/books').json()['counts']['books']==1

def test_multiple_text_exposures_are_deduplicated(client):
    b=upload(client);v=b['versions'][0]['id']
    event={'id':'batch-1','book_id':b['id'],'version_id':v,'start':'2026-12-07T10:01:00+00:00','end':'2026-12-07T10:01:15+00:00','exposures':[{'anchor':'s0:p1','words':10},{'anchor':'s0:p2','words':20}]}
    assert client.post('/api/activity',json=event).status_code==200
    event['id']='batch-2';event['start']='2026-12-07T10:01:15+00:00';event['end']='2026-12-07T10:01:30+00:00'
    assert client.post('/api/activity',json=event).status_code==200
    data=client.get('/api/statistics?start=2026-12-07&end=2026-12-07').json()
    assert data['seconds']==30
    assert data['words']==30


def test_native_install_password_is_exact_and_never_resets_existing_admin(tmp_path):
    from app.main import create_app
    root=tmp_path/'native-data';root.mkdir()
    password='  native-install-password  '
    bootstrap=root/'bootstrap-password';bootstrap.write_text(password,encoding='utf-8')
    headers={'X-Requested-With':'NASReader'}
    with TestClient(create_app(root,[],False),headers=headers) as c:
        assert not bootstrap.exists()
        assert not c.get('/api/auth/status').json()['needs_setup']
        assert c.post('/api/auth/login',json={'password':password}).status_code==200
        upload(c)
    bootstrap.write_text('replacement-must-not-reset',encoding='utf-8')
    with TestClient(create_app(root,[],False),headers=headers) as c:
        assert not bootstrap.exists()
        assert c.post('/api/auth/login',json={'password':'replacement-must-not-reset'}).status_code==401
        assert c.post('/api/auth/login',json={'password':password}).status_code==200
        assert c.get('/api/books').json()['counts']['books']==1


def test_ocr_missing_engine_cancel_retry_and_original_preservation(client,monkeypatch):
    from pypdf import PdfWriter
    from app.worker import process_one
    from app.library import sha
    writer=PdfWriter();writer.add_blank_page(width=200,height=200)
    raw=io.BytesIO();writer.write(raw)
    b=client.post('/api/upload',files={'file':('scan.pdf',raw.getvalue(),'application/pdf')}).json()
    v=b['versions'][0];vid=v['id']
    from pathlib import Path
    original=Path(v['path']);before=sha(original)
    # Source-layout extraction now runs automatically after a PDF import.
    assert process_one(client.app.state.store,[])
    assert client.app.state.store.one("SELECT status FROM jobs WHERE type='layout' AND version_id=?",(vid,))['status']=='done'
    assert client.post('/api/jobs',json={'type':'ocr','version_id':vid,'start_page':2,'end_page':1}).status_code==400
    jid=client.post('/api/jobs',json={'type':'ocr','version_id':vid}).json()['id']
    assert client.post(f'/api/jobs/{jid}/cancel').status_code==200
    assert client.get('/api/jobs').json()[0]['status']=='cancelled'
    assert not process_one(client.app.state.store,[])
    assert client.post(f'/api/jobs/{jid}/retry').status_code==200
    monkeypatch.setattr('app.worker.shutil.which',lambda _:None)
    assert process_one(client.app.state.store,[])
    job=client.get('/api/jobs').json()[0]
    assert job['status']=='failed' and '引擎尚未安装' in job['detail']
    assert sha(original)==before
    assert not client.app.state.store.one('SELECT derived FROM versions WHERE id=?',(vid,))['derived']


def test_replaced_library_file_never_serves_new_bytes_for_old_notes(client,tmp_path):
    from app.library import import_file
    root=tmp_path/'library';root.mkdir(exist_ok=True)
    source=root/'same-name.txt';source.write_text('原始正文甲',encoding='utf-8')
    original=import_file(client.app.state.store,source)
    first=client.get('/api/books').json()['books'][0];vid=first['versions'][0]['id']
    assert client.get(f'/api/versions/{vid}/file').content=='原始正文甲'.encode()
    # Same path and byte length, as with a replaced NAS file or mount root.
    source.write_text('替换正文乙',encoding='utf-8')
    assert client.get(f'/api/versions/{vid}/file').status_code==409
    import_file(client.app.state.store,source)
    assert client.get(f'/api/versions/{vid}/file').status_code==409
    books=client.get('/api/books').json()['books']
    old=next(b for b in books if b['id']==first['id'])
    new=next(b for b in books if b['id']!=first['id'])
    assert old['versions'][0]['available'] is False
    assert client.get(f"/api/versions/{new['versions'][0]['id']}/file").content=='替换正文乙'.encode()
    assert '原始正文甲' in client.get(f'/api/versions/{vid}/content').json()['sections'][0]['text']
    recovered=root/'recovered.txt';recovered.write_text('原始正文甲',encoding='utf-8')
    assert import_file(client.app.state.store,recovered)==first['id']
    assert client.get(f'/api/versions/{vid}/file').content=='原始正文甲'.encode()


def test_backup_restore_missing_ocr_cache_falls_back_and_can_recover(client,tmp_path,monkeypatch):
    from pathlib import Path
    from pypdf import PdfWriter
    from app.library import import_file
    from app.main import create_app
    from app.worker import process_one
    import shutil
    root=tmp_path/'library';root.mkdir(exist_ok=True)
    source=root/'scan.pdf';writer=PdfWriter();writer.add_blank_page(width=200,height=200);writer.write(source)
    import_file(client.app.state.store,source)
    b=client.get('/api/books').json()['books'][0];vid=b['versions'][0]['id']
    missing=client.app.state.store.root/'derived'/(vid+'-missing.pdf')
    client.app.state.store.run('UPDATE versions SET derived=? WHERE id=?',(str(missing),vid))
    backup=client.get('/api/backup').json()
    restored_root=tmp_path/'restored-app-data'
    with TestClient(create_app(restored_root,[root],False),headers={'X-Requested-With':'NASReader'}) as restored:
        restored.post('/api/auth/setup',json={'token':(restored_root/'setup-token.txt').read_text(),'password':'a-secure-restore-password'}).raise_for_status()
        assert restored.post('/api/restore',json=backup).status_code==200
        response=restored.get(f'/api/versions/{vid}/file')
        assert response.status_code==200 and response.content==source.read_bytes()
        # The cache-free backup first rebuilds page coordinates from the PDF.
        assert process_one(restored.app.state.store,[root])
        assert restored.app.state.store.one('SELECT n FROM pages WHERE version_id=?',(vid,))['n']==0
        jid=restored.post('/api/jobs',json={'type':'ocr','version_id':vid}).json()['id']
        calls=[]
        class FakeOCR:
            returncode=0
            def __init__(self,command,**kwargs):
                calls.append(command);shutil.copyfile(command[-2],command[-1])
            def poll(self):return 0
        monkeypatch.setattr('app.worker.shutil.which',lambda _:'fixture-ocr')
        monkeypatch.setattr('app.worker.subprocess.Popen',FakeOCR)
        assert process_one(restored.app.state.store,[root])
        assert restored.app.state.store.one('SELECT status FROM jobs WHERE id=?',(jid,))['status']=='done'
        assert Path(calls[0][-2])==source.resolve()


def test_authorized_rescan_rebinds_existing_hash_from_removed_root(client,tmp_path):
    from app.library import import_file
    from app.main import create_app
    from app.worker import process_one
    old_root=tmp_path/'library';old_root.mkdir(exist_ok=True)
    new_root=tmp_path/'new-library';new_root.mkdir()
    for root in [old_root,new_root]:(root/'book.txt').write_text('同一本书的原始内容',encoding='utf-8')
    bid=import_file(client.app.state.store,old_root/'book.txt')
    store=client.app.state.store
    vid=store.one('SELECT id FROM versions WHERE book_id=?',(bid,))['id']
    with TestClient(create_app(store.root,[new_root],False),headers={'X-Requested-With':'NASReader'}) as moved:
        moved.post('/api/auth/login',json={'password':'a-secure-test-password'}).raise_for_status()
        assert moved.get(f'/api/versions/{vid}/file').status_code==403
        did=moved.post('/api/directories',json={'path':str(new_root)}).json()['id']
        moved.post('/api/jobs',json={'type':'scan','directory_id':did}).raise_for_status()
        assert process_one(store,[new_root])
        assert moved.get('/api/books').json()['counts']['books']==1
        response=moved.get(f'/api/versions/{vid}/file')
        assert response.status_code==200
        assert store.one('SELECT path FROM versions WHERE id=?',(vid,))['path']==str((new_root/'book.txt').resolve())


def test_remove_book_preserves_original_notes_progress_and_rescan_exclusion(client,tmp_path):
    from app.library import import_file,sha
    from app.worker import process_one
    root=tmp_path/'library';root.mkdir(exist_ok=True)
    source=root/'保留原件.txt';source.write_text('第一章\n这是保留在NAS上的原文。',encoding='utf-8')
    bid=import_file(client.app.state.store,source);before=sha(source)
    b=client.get('/api/books').json()['books'][0];vid=b['versions'][0]['id']
    note=client.post('/api/notes',json={'book_id':bid,'version_id':vid,'kind':'annotation','note':'保留笔记','anchor':{}}).json()
    client.put('/api/progress/'+vid,json={'section':0,'fraction':.5})
    client.post('/api/activity',json={'id':'remove-history','book_id':bid,'version_id':vid,'start':'2026-12-07T10:00:00+00:00','end':'2026-12-07T10:00:15+00:00'})
    assert client.post('/api/books/remove',json={'book_ids':[bid]}).status_code==200
    assert client.post('/api/books/remove',json={'book_ids':[bid]}).status_code==200
    assert client.get('/api/books').json()['counts']=={'books':0,'files':0,'archives':0}
    assert client.get('/api/books?removed=true').json()['books'][0]['id']==bid
    assert client.get('/api/books?include_removed=true').json()['books'][0]['removed'] is True
    assert client.get('/api/notes').json()[0]['id']==note['id']
    assert client.get('/api/progress/'+vid).json()['fraction']==.5
    assert client.get('/api/statistics?start=2026-12-07&end=2026-12-07').json()['seconds']==15
    assert sha(source)==before
    did=client.post('/api/directories',json={'path':str(root)}).json()['id']
    client.post('/api/jobs',json={'type':'scan','directory_id':did})
    assert process_one(client.app.state.store,[root])
    assert client.get('/api/books').json()['books']==[]
    assert client.post('/api/books/restore',json={'book_ids':[bid]}).status_code==200
    restored=client.get('/api/books').json()['books'][0]
    assert restored['id']==bid and restored['versions'][0]['id']==vid
    assert restored['removed'] is False and sha(source)==before


def test_batch_remove_is_atomic_and_restorable(client):
    a=upload(client,'一本.txt','第一本书');b=upload(client,'二本.txt','第二本书')
    assert client.post('/api/books/remove',json={'book_ids':[a['id'],'unknown']}).status_code==400
    assert client.get('/api/books').json()['counts']['books']==2
    for invalid in [[],None,'not-a-list']:
        assert client.post('/api/books/remove',json={'book_ids':invalid}).status_code==400
    assert client.post('/api/books/remove',json={'book_ids':[a['id'],b['id']]}).status_code==200
    assert len(client.get('/api/books?removed=true').json()['books'])==2
    assert client.post('/api/books/restore',json={'book_ids':[a['id']]}).status_code==200
    assert client.get('/api/books').json()['counts']['books']==1
    assert len(client.get('/api/books?include_removed=true').json()['books'])==2


def test_removed_state_survives_restart_and_backup_restore(client,tmp_path):
    from app.main import create_app
    b=upload(client);client.post('/api/books/remove',json={'book_ids':[b['id']]}).raise_for_status()
    backup=client.get('/api/backup').json()
    assert backup['tables']['removed_books'][0]['book_id']==b['id']
    path=tmp_path/'restore-hidden'
    with TestClient(create_app(path,[],False),headers={'X-Requested-With':'NASReader'}) as restored:
        restored.post('/api/auth/setup',json={'token':(path/'setup-token.txt').read_text(),'password':'a-secure-restore-password'}).raise_for_status()
        restored.post('/api/restore',json=backup).raise_for_status()
        assert restored.get('/api/books').json()['books']==[]
        assert restored.get('/api/books?removed=true').json()['books'][0]['id']==b['id']
    with TestClient(create_app(path,[],False),headers={'X-Requested-With':'NASReader'}) as restarted:
        restarted.post('/api/auth/login',json={'password':'a-secure-restore-password'}).raise_for_status()
        assert restarted.get('/api/books?removed=true').json()['books'][0]['id']==b['id']
        restarted.post('/api/books/restore',json={'book_ids':[b['id']]}).raise_for_status()
        assert restarted.get('/api/books').json()['counts']['books']==1


def test_add_existing_books_to_shelf_appends_without_duplicates(client):
    a=upload(client,'原有.txt','原有内容');b=upload(client,'新增.txt','新增内容')
    shelf=client.post('/api/shelves',json={'name':'自选书单','book_ids':[a['id']]}).json()
    endpoint='/api/shelves/'+shelf['id']+'/books'
    assert client.post(endpoint,json={'book_ids':[b['id'],a['id']]}).status_code==200
    assert client.post(endpoint,json={'book_ids':[b['id']]}).status_code==200
    assert client.get('/api/shelves').json()[0]['book_ids']==[a['id'],b['id']]
    assert client.post(endpoint,json={'book_ids':[a['id'],'unknown']}).status_code==400
    assert client.get('/api/shelves').json()[0]['book_ids']==[a['id'],b['id']]


def test_upload_into_shelf_is_also_in_global_library_and_deduplicates(client):
    shelf=client.post('/api/shelves',json={'name':'当前书单','book_ids':[]}).json()
    for _ in range(2):
        response=client.post('/api/upload',data={'shelf_id':shelf['id']},files={'file':('上传图书.txt','上传到当前书单的正文'.encode(),'text/plain')})
        assert response.status_code==200
        bid=response.json()['id']
        assert client.get('/api/shelves').json()[0]['book_ids']==[bid]
    assert client.get('/api/books').json()['counts']['books']==1
    assert client.get('/api/books').json()['books'][0]['id']==bid


def test_shelf_move_preserves_books_added_after_client_snapshot(client):
    a=upload(client,'甲.txt','甲的内容');b=upload(client,'乙.txt','乙的内容');c=upload(client,'丙.txt','丙的内容')
    shelf=client.post('/api/shelves',json={'name':'并发书单','book_ids':[a['id'],b['id']]}).json()
    endpoint='/api/shelves/'+shelf['id']
    assert client.post(endpoint+'/books',json={'book_ids':[c['id']]}).status_code==200
    response=client.post(endpoint+'/move',json={'book_id':b['id'],'direction':-1})
    assert response.status_code==200,response.text
    assert client.get('/api/shelves').json()[0]['book_ids']==[b['id'],a['id'],c['id']]
    assert client.post(endpoint+'/move',json={'book_id':c['id'],'direction':1}).status_code==200
    assert client.post(endpoint+'/move',json={'book_id':'missing','direction':-1}).status_code==404
    assert client.post(endpoint+'/move',json={'book_id':a['id'],'direction':2}).status_code==400
    assert client.get('/api/shelves').json()[0]['book_ids']==[b['id'],a['id'],c['id']]


def test_shelf_reading_order_is_independent_preserves_removed_slots_and_survives_backup(client):
    a,b,c=[upload(client,f'{x}.txt',x)['id'] for x in ('甲','乙','丙')]
    original=[a,b,c]
    first=client.post('/api/shelves',json={'name':'顺序一','book_ids':original}).json()
    other=client.post('/api/shelves',json={'name':'顺序二','book_ids':original}).json()
    client.post('/api/books/remove',json={'book_ids':[b]}).raise_for_status()
    endpoint=f"/api/shelves/{first['id']}/books/order"
    rejected=client.put(endpoint,json={'expected_ids':original,'book_ids':[b,c,a]})
    assert rejected.status_code==409
    result=client.put(endpoint,json={'expected_ids':original,'book_ids':[c,b,a]})
    assert result.status_code==200,result.text
    assert result.json()=={**first,'book_ids':[c,b,a]}
    assert {s['id']:s['book_ids'] for s in client.get('/api/shelves').json()}[other['id']]==original
    assert {s['id']:json.loads(s['book_ids']) for s in client.get('/api/backup').json()['tables']['shelves']}[first['id']]==[c,b,a]


def test_shelf_reading_order_rejects_stale_order_or_membership_without_overwriting_rename(client):
    a,b,c=[upload(client,f'{x}.txt',x)['id'] for x in ('丁','戊','己')]
    shelf=client.post('/api/shelves',json={'name':'保存前名称','book_ids':[a,b]}).json()
    endpoint=f"/api/shelves/{shelf['id']}"
    client.patch(endpoint+'/name',json={'name':'同时改名'}).raise_for_status()
    saved=client.put(endpoint+'/books/order',json={'expected_ids':[a,b],'book_ids':[b,a]}).json()
    assert saved['name']=='同时改名' and saved['book_ids']==[b,a]
    assert client.put(endpoint+'/books/order',json={'expected_ids':[a,b],'book_ids':[a,b]}).status_code==409
    client.post(endpoint+'/books',json={'book_ids':[c]}).raise_for_status()
    assert client.put(endpoint+'/books/order',json={'expected_ids':[b,a],'book_ids':[a,b]}).status_code==409
    assert client.put(endpoint+'/books/order',json={'expected_ids':[b,a,c],'book_ids':[a,a,c]}).status_code==400
    assert client.get('/api/shelves').json()[0]['book_ids']==[b,a,c]


def test_stale_shelf_replacement_cannot_erase_concurrent_addition(client):
    a=upload(client,'旧.txt','旧书内容');b=upload(client,'新.txt','新书内容')
    shelf=client.post('/api/shelves',json={'name':'并发书单','book_ids':[a['id']]}).json()
    endpoint='/api/shelves/'+shelf['id']
    client.post(endpoint+'/books',json={'book_ids':[b['id']]})
    assert client.put(endpoint,json=shelf).status_code==409
    assert client.get('/api/shelves').json()[0]['book_ids']==[a['id'],b['id']]


def test_upload_rejects_missing_shelf_and_archive_without_saving_files(client):
    directory=client.app.state.store.root/'uploads';before=set(directory.iterdir())
    response=client.post('/api/upload',data={'shelf_id':'missing'},files={'file':('书.txt',b'book')})
    assert response.status_code==404
    shelf=client.post('/api/shelves',json={'name':'书单','book_ids':[]}).json()
    response=client.post('/api/upload',data={'shelf_id':shelf['id']},files={'file':('archive.zip',b'not-a-book')})
    assert response.status_code==400
    assert set(directory.iterdir())==before


def test_explicit_upload_restores_removed_book_and_adds_to_current_shelf(client):
    from pathlib import Path
    b=upload(client,'原始.txt','同一份书籍内容');source=Path(b['versions'][0]['path']);original=source.read_bytes()
    note=client.post('/api/notes',json={'book_id':b['id'],'kind':'book','note':'保留旧笔记','anchor':{}}).json()
    client.post('/api/books/remove',json={'book_ids':[b['id']]}).raise_for_status()
    shelf=client.post('/api/shelves',json={'name':'重新阅读','book_ids':[]}).json()
    response=client.post('/api/upload',data={'shelf_id':shelf['id']},files={'file':('重新上传.txt',original)})
    assert response.status_code==200 and response.json()['id']==b['id']
    assert response.json()['removed'] is False
    assert client.get('/api/books').json()['counts']['books']==1
    assert client.get('/api/shelves').json()[0]['book_ids']==[b['id']]
    assert client.get('/api/notes').json()[0]['id']==note['id']
    assert source.read_bytes()==original


def test_shelf_removed_during_upload_still_keeps_book_in_global_library(client,monkeypatch):
    import app.main as module
    original_import=module.import_file
    shelf=client.post('/api/shelves',json={'name':'临时书单','book_ids':[]}).json()
    def remove_during_import(store,path,roots=None,**options):
        bid=original_import(store,path,roots,**options);store.run('DELETE FROM shelves WHERE id=?',(shelf['id'],));return bid
    monkeypatch.setattr(module,'import_file',remove_during_import)
    response=client.post('/api/upload',data={'shelf_id':shelf['id']},files={'file':('并发上传.txt','保留此次上传'.encode())})
    assert response.status_code==200
    assert response.json()['shelf_id'] is None and '总书库' in response.json()['warning']
    assert client.get('/api/books').json()['counts']['books']==1


def test_legacy_backup_without_removed_table_remains_compatible(client,tmp_path):
    from app.main import create_app
    upload(client);backup=client.get('/api/backup').json();backup['tables'].pop('removed_books')
    path=tmp_path/'legacy-restore'
    with TestClient(create_app(path,[],False),headers={'X-Requested-With':'NASReader'}) as restored:
        restored.post('/api/auth/setup',json={'token':(path/'setup-token.txt').read_text(),'password':'a-secure-restore-password'}).raise_for_status()
        assert restored.post('/api/restore',json=backup).status_code==200
        assert restored.get('/api/books').json()['counts']['books']==1


def test_library_listing_has_bounded_database_io_and_never_stats_sources(client,monkeypatch):
    from contextlib import contextmanager
    from pathlib import Path
    store=client.app.state.store
    source=store.root/'uploads'/'snapshot.txt';source.write_text('snapshot',encoding='utf-8')
    with store.db() as d:
        d.executemany('INSERT INTO books(id,title,created) VALUES(?,?,?)',[(f'budget-b{i}',f'Book {i}',f'{i:03}') for i in range(25)])
        d.executemany('INSERT INTO versions(id,book_id,hash,path,format,created) VALUES(?,?,?,?,?,?)',[(f'budget-v{i}',f'budget-b{i//2}',f'budget-h{i}',str(source),'txt',f'{i:03}') for i in range(50)])
    counts={'connections':0,'queries':0,'source_checks':0,'source_stats':0};original_db=store.db;original_is_file=Path.is_file;original_stat=Path.stat
    @contextmanager
    def counted_db():
        counts['connections']+=1
        with original_db() as d:
            d.set_trace_callback(lambda sql:counts.__setitem__('queries',counts['queries']+1) if sql.lstrip().upper().startswith('SELECT') else None)
            yield d
    def counted_is_file(path):
        if path==source:counts['source_checks']+=1
        return original_is_file(path)
    def counted_stat(path,*args,**kwargs):
        if path==source:counts['source_stats']+=1
        return original_stat(path,*args,**kwargs)
    monkeypatch.setattr(store,'db',counted_db);monkeypatch.setattr(Path,'is_file',counted_is_file);monkeypatch.setattr(Path,'stat',counted_stat)
    response=client.get('/api/books')
    assert response.status_code==200
    assert response.json()['counts']=={'books':25,'files':50,'archives':0}
    assert len(response.json()['books'])==25
    assert counts['connections']<=2,counts
    assert counts['queries']<=8,counts
    assert counts['source_checks']==0,counts
    assert counts['source_stats']==0,counts


def test_library_snapshot_preserves_counts_filters_version_order_and_newest_progress(client):
    store=client.app.state.store
    source=store.root/'uploads'/'snapshot-shape.txt';source.write_text('snapshot',encoding='utf-8')
    with store.db() as d:
        d.execute("INSERT INTO books(id,title,tags,favorite,created,updated) VALUES('shape-a','Active','[\"tag\"]',1,'2026-01-02','2026-01-03')")
        d.execute("INSERT INTO books(id,title,created) VALUES('shape-b','Removed','2026-01-01')")
        d.execute("INSERT INTO books(id,title,created) VALUES('shape-empty','No version','2025-01-01')")
        d.execute("INSERT INTO removed_books VALUES('shape-b','2026-01-04')")
        for vid,bid,fmt,created in [('shape-v2','shape-a','txt','2026-01-02'),('shape-v1','shape-a','epub','2026-01-01'),('shape-v3','shape-b','txt','2026-01-03'),('shape-zip',None,'zip','2026-01-01')]:
            d.execute('INSERT INTO versions(id,book_id,hash,path,format,created) VALUES(?,?,?,?,?,?)',(vid,bid,vid,str(source),fmt,created))
        d.execute('INSERT INTO progress VALUES(?,?,?)',('shape-v1','{"section":3,"fraction":0.7}','2026-01-05'))
        d.execute('INSERT INTO progress VALUES(?,?,?)',('shape-v2','{"section":1,"fraction":0.1}','2026-01-04'))
    active=client.get('/api/books').json()
    assert active['counts']=={'books':2,'files':2,'archives':1}
    assert active['archives']==[{'id':'shape-zip','path':str(source),'format':'zip'}]
    assert [b['id'] for b in active['books']]==['shape-a','shape-empty']
    a,empty=active['books']
    assert a['removed'] is False and a['tags']==['tag'] and a['favorite'] is True
    assert [v['id'] for v in a['versions']]==['shape-v1','shape-v2']
    assert all(v['filename']=='snapshot-shape.txt' and v['available'] is True for v in a['versions'])
    assert a['progress']=={'version_id':'shape-v1','position':{'section':3,'fraction':0.7},'updated':'2026-01-05'}
    assert empty['versions']==[] and empty['progress'] is None
    assert a==client.get('/api/books/shape-a').json()
    removed=client.get('/api/books?removed=true').json()
    assert removed['counts']==active['counts'] and removed['archives']==active['archives']
    assert [b['id'] for b in removed['books']]==['shape-b'] and removed['books'][0]['removed'] is True
    all_books=client.get('/api/books?include_removed=true').json()['books']
    assert [b['id'] for b in all_books]==['shape-a','shape-b','shape-empty']
    assert client.get('/api/books?removed=true&include_removed=true').json()==removed


def test_library_list_uses_known_availability_but_detail_rechecks_missing_source(client):
    from pathlib import Path
    b=upload(client);v=b['versions'][0]
    Path(v['path']).unlink()
    listed=client.get('/api/books').json()['books'][0]
    assert listed['versions'][0]['available'] is True
    assert client.get('/api/books/'+b['id']).json()['versions'][0]['available'] is False
    assert client.get('/api/versions/'+v['id']+'/file').status_code==404


@pytest.mark.parametrize('name',['cached.txt','cached.epub','cached.pdf'])
def test_indexed_content_never_reads_or_hashes_original_but_file_still_verifies(client,monkeypatch,name):
    from pathlib import Path
    import app.library as library
    b=upload(client,'cached.txt','Original indexed text');vid=b['versions'][0]['id'];source=Path(b['versions'][0]['path'])
    # Model an already indexed version in each format without invoking parsers:
    # this route must not depend on reopening the original container.
    renamed=source.with_name(name);source.rename(renamed);source=renamed
    client.app.state.store.run('UPDATE versions SET path=?,format=? WHERE id=?',(str(source),source.suffix[1:],vid))
    client.app.state.store.run('INSERT OR REPLACE INTO pages VALUES(?,?,?,?)',(vid,0,'Cached section','Original indexed text'))
    library._verified_hash.cache_clear()
    original_open=Path.open;reads=[]
    def counted_open(path,*args,**kwargs):
        if path==source:reads.append(args[0] if args else kwargs.get('mode','r'))
        return original_open(path,*args,**kwargs)
    monkeypatch.setattr(Path,'open',counted_open)
    response=client.get(f'/api/versions/{vid}/content')
    assert response.status_code==200
    assert response.json()['sections']==[{'n':0,'title':'Cached section','text':'Original indexed text'}]
    assert reads==[],reads
    assert response.json()['version']['available'] is True
    # Change bytes without changing length; cached text remains the old version.
    source.write_bytes(b'Changed! indexed text')
    assert client.get(f'/api/versions/{vid}/file').status_code==409
    cached=client.get(f'/api/versions/{vid}/content').json()
    assert cached['version']['available'] is False
    assert cached['sections'][0]['text']=='Original indexed text'


def test_indexed_content_survives_missing_and_unauthorized_original(client,tmp_path):
    from pathlib import Path
    b=upload(client,text='Indexed text survives missing files');vid=b['versions'][0]['id'];source=Path(b['versions'][0]['path'])
    source.unlink()
    missing=client.get(f'/api/versions/{vid}/content')
    assert missing.status_code==200 and missing.json()['version']['available'] is False
    assert missing.json()['sections'][0]['text']=='Indexed text survives missing files'
    outside=tmp_path/'not-authorized.txt';outside.write_text('other bytes',encoding='utf-8')
    client.app.state.store.run('UPDATE versions SET path=? WHERE id=?',(str(outside),vid))
    denied=client.get(f'/api/versions/{vid}/content')
    assert denied.status_code==200 and denied.json()['version']['available'] is False
    assert denied.json()['sections']==missing.json()['sections']
    assert client.get(f'/api/versions/{vid}/file').status_code==403


def test_large_book_and_indexed_text_responses_compress_only_when_accepted(client):
    b=upload(client,text='第一章\n'+'可压缩的正文内容。'*700);vid=b['versions'][0]['id']
    upload(client,'第二本.txt','Another book makes the listing larger than the compression threshold')
    for url in ['/api/books',f'/api/versions/{vid}/content']:
        plain=client.get(url,headers={'Accept-Encoding':'identity'})
        compressed=client.get(url,headers={'Accept-Encoding':'gzip'})
        assert plain.status_code==compressed.status_code==200
        assert 'content-encoding' not in plain.headers
        assert compressed.headers.get('content-encoding')=='gzip'
        assert compressed.content==plain.content
        assert 'accept-encoding' in compressed.headers.get('vary','').lower()
        assert compressed.headers['content-security-policy']==plain.headers['content-security-policy']
        assert compressed.headers['cache-control']=='no-store'
    assert 'content-encoding' not in client.get('/api/health',headers={'Accept-Encoding':'gzip'}).headers
    assert client.post('/api/preferences',json={},headers={'Accept-Encoding':'gzip','Origin':'https://evil.example'}).status_code==403


def test_original_pdf_bytes_and_ranges_are_not_gzipped(client):
    from pypdf import PdfWriter
    writer=PdfWriter();writer.add_blank_page(width=200,height=200);writer.add_metadata({'/Subject':'PDF metadata '*1000})
    raw=io.BytesIO();writer.write(raw);payload=raw.getvalue()
    b=client.post('/api/upload',files={'file':('range-test.pdf',payload,'application/pdf')}).json();vid=b['versions'][0]['id']
    whole=client.get(f'/api/versions/{vid}/file',headers={'Accept-Encoding':'gzip'})
    assert whole.status_code==200 and whole.content==payload
    assert 'content-encoding' not in whole.headers
    part=client.get(f'/api/versions/{vid}/file',headers={'Accept-Encoding':'gzip','Range':'bytes=0-2047'})
    assert part.status_code==206 and part.content==payload[:2048]
    assert part.headers['content-range']==f'bytes 0-2047/{len(payload)}'
    assert 'content-encoding' not in part.headers
