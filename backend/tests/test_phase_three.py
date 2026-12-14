from test_app import client, upload


def test_recent_keeps_only_reading_and_lifetime_includes_early_history(client):
    first=upload(client)
    other=upload(client,'another.txt','Another text')
    vid=first['versions'][0]['id']
    client.put('/api/progress/'+vid,json={'section':0,'fraction':0.3}).raise_for_status()
    client.put('/api/progress/'+other['versions'][0]['id'],json={'section':0,'completed':True}).raise_for_status()
    assert [b['id'] for b in client.get('/api/catalog/summary').json()['recent']]==[first['id']]
    store=client.app.state.store
    store.run('INSERT INTO intervals VALUES(?,?,?,?,?,?)',('early',first['id'],vid,
        '2018-03-01T16:00:05Z','2018-03-01T16:00:20Z',1))
    result=client.get('/api/statistics',params={'book_id':first['id'],'lifetime':'true'}).raise_for_status().json()
    assert result['start']=='2018-03-02' and result['seconds']==15


def test_undo_highlight_does_not_delete_a_later_annotation(client):
    first=upload(client)
    note=client.post('/api/notes',json={'book_id':first['id'],'version_id':first['versions'][0]['id'],
        'kind':'highlight','quote':'test'}).raise_for_status().json()
    path='/api/notes/'+note['id']
    client.patch(path,json={'revision':1,'note':'later comment'}).raise_for_status()
    assert client.delete(path+'?undo_highlight=true').status_code==409
    assert client.get('/api/notes').json()[0]['note']=='later comment'
