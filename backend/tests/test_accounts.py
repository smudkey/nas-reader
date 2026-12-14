from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from fastapi.testclient import TestClient

from test_app import client, upload


def reader(admin, name):
    login = dict(username=name, password=uuid4().hex)
    admin.post('/api/accounts', json=login).raise_for_status()
    other = TestClient(admin.app, headers={'X-Requested-With':'NASReader'})
    other.post('/api/auth/login', json=login).raise_for_status()
    assert other.get('/api/auth/status').json()['role']=='reader'
    return other


def test_directory_text_formats_and_filenames(client,tmp_path):
    from app.worker import process_one
    root=tmp_path/'library'
    root.mkdir(exist_ok=True)
    for n,ext in enumerate(['TXT','md','Markdown']):
        (root/('原题'+str(n)+'.'+ext)).write_text('第'+str(n)+'章\n\n时间的价值',encoding='utf-8')
    directory=client.post('/api/directories',json={'path':str(root)}).json()
    client.post('/api/jobs',json={'type':'scan','directory_id':directory['id']}).raise_for_status()
    assert process_one(client.app.state.store,[root])
    who=reader(client,'读者甲')
    def search(**params):
        return who.get('/api/catalog/page',params=params).raise_for_status().json()
    for q in ('Markdown','*.md','.markdown','MD'):
        assert search(q=q)['total']==2
    assert search(fmt='md')['total']==search(fmt='MARKDOWN')['total']==2
    assert search(q='TXT')['total']==search(fmt='TXT')['total']==1
    bid=search(q='txt')['books'][0]['id']
    client.patch('/api/books/'+bid,json={'title':'新标题'}).raise_for_status()
    assert search(q='原题0.txt')['total']==1
    added=upload(client,'上传时的文件.txt','文件名不等于书名')
    client.patch('/api/books/'+added['id'],json={'title':'已编辑的书名'}).raise_for_status()
    assert search(q='上传时的文件.txt')['total']==1
    assert len(who.post('/api/search/text',json={'query':'时间的价值'}).json()['items'])==3


def test_private_reading_across_accounts(client):
    book=upload(client)
    bid=book['id']
    vid=book['versions'][0]['id']
    a,b=reader(client,'alice'),reader(client,'bob')
    def read(pair):
        c,frac=pair
        for _ in range(2):
            c.put('/api/progress/'+vid,json={'fraction':frac}).raise_for_status()
            c.patch('/api/preferences',json={'fontSize':int(20+10*frac)}).raise_for_status()
        c.post('/api/shelves',json={'name':str(frac),'book_ids':[bid]}).raise_for_status()
        n=c.post('/api/notes',json={'book_id':bid,'version_id':vid,'note':str(frac)}).raise_for_status().json()
        c.patch('/api/notes/'+n['id'],json={'revision':1,'important':True}).raise_for_status()
        return n['id']
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids=list(pool.map(read,[(a,.2),(b,.6)]))
    assert not client.get('/api/notes').json()
    assert a.get('/api/shelves').json()[0]['name']=='0.2'
    assert b.get('/api/shelves').json()[0]['name']=='0.6'
    assert a.get('/api/preferences').json()['fontSize']==22
    assert b.get('/api/preferences').json()['fontSize']==26
    assert a.get('/api/progress/'+vid).json()['fraction']==.2
    assert b.get('/api/progress/'+vid).json()['fraction']==.6
    assert a.get('/api/catalog/summary').json()['counts']['reading']==1
    assert not client.get('/api/catalog/summary').json()['recent']
    assert a.patch('/api/notes/'+ids[1],json={'revision':2,'note':'not mine'}).status_code==404
    assert a.post('/api/catalog/notes',json={'view':'notes'}).json()['items'][0]['id']==ids[0]
    a.patch('/api/books/'+bid,json={'favorite':True,'status':'finished'}).raise_for_status()
    assert a.get('/api/books/'+bid).json()['favorite']
    assert not b.get('/api/books/'+bid).json()['favorite']
    assert a.get('/api/statistics').json()['completed']==1
    assert b.get('/api/statistics').json()['completed']==0
    a.post('/api/wishlist',json={'title':'我的愿望'}).raise_for_status()
    assert not b.get('/api/wishlist').json()['wishes']
    assert a.get('/api/versions/'+vid+'/file').is_success
    assert 'uploads' not in a.get('/api/versions/'+vid+'/content').json()['version']['path']
    assert a.get('/api/backup').status_code==403
    assert a.get('/api/filesystem').status_code==403
    assert a.post('/api/jobs',json={'type':'scan'}).status_code==403
    assert a.patch('/api/books/'+bid,json={'title':'全局改名'}).status_code==403
    other=upload(client,'不同版本.md','# 不同版本')
    a.patch('/api/books/'+other['id'],json={'favorite':True}).raise_for_status()
    client.post('/api/books/'+bid+'/merge',json={'other_id':other['id']}).raise_for_status()
    assert a.get('/api/books/'+bid).json()['favorite']
    client.post('/api/books/remove',json={'book_ids':[bid]}).raise_for_status()
    assert a.get('/api/versions/'+vid+'/file').status_code==404
    assert a.get('/api/books/'+bid).status_code==404


def test_mobile_and_revocation(client):
    book=upload(client)
    vid=book['versions'][0]['id']
    a,b=reader(client,'a'),reader(client,'b')
    identity='/api/mobile/identity'
    left,right=[c.get(identity).json()['library'] for c in (a,b)]
    assert len({left,right,client.get(identity).json()['library']})==3
    operation=dict(id=uuid4().hex,version=vid,kind='progress',library=left,value={'fraction':.3,'section':0})
    a.post('/api/mobile/sync',json=operation).raise_for_status()
    assert b.post('/api/mobile/sync',json=operation).status_code==409
    assert not b.get('/api/mobile/state/'+vid).json()['progress']
    b.post('/api/mobile/sync',json={**operation,'library':right}).raise_for_status()
    assert a.get('/api/accounts').status_code==403
    client.patch('/api/accounts/a',json={'enabled':False}).raise_for_status()
    assert a.get(identity).status_code==401
    assert b.get(identity).is_success
    client.patch('/api/accounts/b',json={'password':uuid4().hex}).raise_for_status()
    assert b.get(identity).status_code==401


def test_existing_owner_migration_and_private_activity(tmp_path):
    import sqlite3
    from app.main import create_app, password_hash
    from datetime import datetime, timezone, timedelta
    folder=tmp_path/'existing'
    folder.mkdir()
    password=uuid4().hex
    connection=sqlite3.connect(folder/'reader.sqlite3')
    connection.execute('CREATE TABLE users(id TEXT PRIMARY KEY,password TEXT NOT NULL)')
    connection.execute('CREATE TABLE sessions(token TEXT PRIMARY KEY,expires REAL NOT NULL)')
    connection.execute('INSERT INTO users VALUES(?,?)',('admin',password_hash(password)))
    connection.commit()
    connection.close()
    app=create_app(folder,[tmp_path/'library'],False)
    with TestClient(app,headers={'X-Requested-With':'NASReader'}) as admin:
        admin.post('/api/auth/login',json={'password':password}).raise_for_status()
        assert admin.get('/api/auth/status').json()['role']=='admin'
        book=upload(admin)
        bid,vid=book['id'],book['versions'][0]['id']
        who=reader(admin,'reader-2')
        end=datetime.now(timezone.utc)
        activity={'id':uuid4().hex,'book_id':bid,'version_id':vid,'end':end.isoformat(),
                  'start':(end-timedelta(seconds=20)).isoformat(),'words':105,'anchor':'chapter'}
        for _ in range(2):
            who.post('/api/activity',json=activity).raise_for_status()
        stats=who.get('/api/statistics?lifetime=true').raise_for_status().json()
        assert stats['words']==105 and stats['seconds']==20
        assert admin.get('/api/statistics?lifetime=true').json()['words']==0
        who.post('/api/smart-shelves',json={'action':'save','rule':{'name':'文档','format':'txt'}}).raise_for_status()
        assert len(who.post('/api/smart-shelves',json={'action':'list'}).json()['items'])==1
        assert not admin.post('/api/smart-shelves',json={'action':'list'}).json()['items']
        who.post('/api/wishlist',json={'title':'另一本书'}).raise_for_status()
        upload(admin,'另一本书.txt','新书内容')
        assert who.get('/api/wishlist').json()['wishes'][0]['fulfilled_at']
        backup=admin.get('/api/backup').json()['tables']
        assert not backup['intervals'] and not backup['wishlist'] and 'users' not in backup
