from app.discovery import index_batch
from test_app import client, upload


def search(client, term, after=0):
    return client.post('/api/search/text', json={'query':term,'after':after}).raise_for_status().json()


def test_literal_search_index_ocr_and_removal(client):
    book=upload(client)
    store=client.app.state.store
    vid=book['versions'][0]['id']
    store.run('UPDATE pages SET text=? WHERE version_id=?',('页首\n\n📘读书方法 100%_X',vid))
    initial=search(client,'读书方法')
    assert len(initial['items'])==1
    hit=initial['items'][0]
    assert (hit['offset'],hit['length'],hit['paragraph'])==(2,4,1)
    assert index_batch(store)==store.search_index
    assert search(client,'读书方法')==initial
    assert search(client,'读书')==initial|{'items':[dict(hit,match='读书',length=2,post='方法 100%_X')]}
    assert search(client,'%_x')['items'][0]['match']=='%_X'
    assert not search(client,'0__X')['items']
    store.run('UPDATE pages SET text=? WHERE version_id=?',('识别后的文字',vid))
    assert not search(client,'读书方法')['items']
    assert search(client,'识别后')['items'][0]['book']==book['id']
    for action,count in [('remove',0),('restore',1)]:
        client.post('/api/books/'+action,json={'book_ids':[book['id']]}).raise_for_status()
        assert len(search(client,'识别后')['items'])==count
    store.run('DELETE FROM pages WHERE version_id=?',(vid,))
    assert not search(client,'识别后')['items']
    store.run('INSERT INTO pages VALUES(?,?,?,?)',(vid,0,'','全新内容'))
    assert search(client,'全新内容')['items']
    assert client.post('/api/search/text',json={'query':'  '}).status_code==422


def test_cursor_across_index_boundary(client):
    vid=upload(client)['versions'][0]['id']
    store=client.app.state.store
    with store.db() as db:
        db.executemany('INSERT INTO pages VALUES(?,?,?,?)',[(vid,n,'','Page number '+str(n)) for n in range(1,55)])
    index_batch(store)
    cursor=0
    found=[]
    while cursor is not None:
        result=search(client,'NUMBER',cursor)
        found.extend(row['section'] for row in result['items'])
        cursor=result['next']
        index_batch(store)
    assert found==list(range(1,55))


def test_smart_shelf_recomputes_without_changing_manual_shelves(client):
    book=upload(client)
    client.post('/api/shelves',json={'name':'顺序','book_ids':[book['id']]}).raise_for_status()
    manual=client.get('/api/shelves').json()
    endpoint='/api/smart-shelves'
    def request(action,**data):
        return client.post(endpoint,json=dict(action=action,**data)).raise_for_status().json()
    rule=dict(name='在读札记',keyword='示例',format='txt',annotated=True,status='reading',favorite=True,sort='progress')
    saved=request('save',rule=rule)
    assert request('match',rule=rule)['total']==0
    vid=book['versions'][0]['id']
    client.put('/api/progress/'+vid,json={'section':0,'fraction':0.4}).raise_for_status()
    client.app.state.store.run('UPDATE books SET favorite=1')
    assert request('match',rule=rule)['total']==0
    client.post('/api/notes',json={'book_id':book['id'],'version_id':vid,'kind':'highlight','quote':'示例'}).raise_for_status()
    assert request('match',rule=rule)['books'][0]['id']==book['id']
    renamed=request('save',**{**saved,'rule':dict(rule,name='我的札记')})
    assert client.post(endpoint,json=dict(action='delete',**saved)).status_code==409
    backup=client.get('/api/backup').json()
    request('delete',**renamed)
    assert request('list')['items']==[]
    assert client.get('/api/shelves').json()==manual
    client.post('/api/restore',json=backup).raise_for_status()
    assert request('list')['items']==[renamed]
    assert client.post(endpoint,json={'action':'list','library':'other'}).status_code==409
