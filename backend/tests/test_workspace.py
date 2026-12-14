from test_app import client, upload


def test_notebook_search_paging_and_source_availability(client):
    first = upload(client)
    second = upload(client, '第二本.txt', '独立内容')
    for index, book in enumerate([first, first, second]):
        client.post('/api/notes', json=dict(book_id=book['id'], version_id=book['versions'][0]['id'],
                    kind='annotation', important=index == 0, note='#复习 '+str(index))).raise_for_status()
    path = '/api/catalog/notes'
    def query(**params):
        return client.post(path, json=params).raise_for_status().json()
    assert client.post(path, json={'library':'different'}).status_code == 409
    result = query(q='#复习', size=1)
    assert (result['total'], result['books'], len(result['items'])) == (3, 2, 1)
    assert query(q='#复习', size=1, page=2)['items'][0]['book_id'] != result['items'][0]['book_id']
    review = query(view='review', kind='important')['items']
    assert len(review) == 1 and review[0]['readable'] == first['versions'][0]['id']
    with client.app.state.store.db() as db:
        db.execute('UPDATE versions SET available=0 WHERE book_id=?', (first['id'],))
    note = query(view='notes', note=review[0]['id'])['items'][0]
    assert not note['readable'] and note['note'] == '#复习 0'
    assert not query(view='notes', book=second['id'], note=note['id'])['items']


def test_shelf_summary_next_and_completion_history(client):
    books = [upload(client, str(i)+'.txt', '内容 '+str(i)) for i in range(4)]
    ids = [book['id'] for book in books]
    sid = client.post('/api/shelves', json={'name':'顺序','book_ids':ids}).raise_for_status().json()['id']
    with client.app.state.store.db() as db:
        db.execute('UPDATE versions SET available=0 WHERE book_id=?', (ids[2],))
    for _ in range(2):
        client.patch('/api/books/'+ids[1], json={'status':'finished'}).raise_for_status()
    client.put('/api/progress/'+books[0]['versions'][0]['id'],json={'section':0,'fraction':.5}).raise_for_status()
    summary = client.get('/api/catalog/shelf-summary').raise_for_status().json()[sid]
    assert summary['total'] == 4 and summary['finished'] == 1 and summary['reading'] == 1
    assert summary['recent'] == books[0]['title'] and len(summary['covers']) == 4
    path = '/api/catalog/next/'+sid+'/'
    assert client.get(path+ids[0]).json()['next']['id'] == ids[-1]
    assert not client.get(path+ids[-1]).json()
    backup = client.get('/api/backup').raise_for_status().json()
    assert len(backup['tables']['reading_completions']) == 1
    with client.app.state.store.db() as db:
        db.execute('DELETE FROM reading_completions')
    client.post('/api/restore', json=backup).raise_for_status()
    assert client.get('/api/statistics?lifetime=true').json()['completed'] == 1
    assert client.get('/api/statistics?book_id='+ids[0]).json()['completed'] == 0


def test_imported_finished_book_does_not_create_a_completion_today(client):
    from app.backup import adopt_metadata
    book = upload(client)
    with client.app.state.store.db() as db:
        adopt_metadata(db,book['id'],{'status':'finished'})
    assert client.get('/api/statistics?lifetime=true').json()['completed'] == 0
    path = '/api/progress/'+book['versions'][0]['id']
    client.put(path,json={'restart':True,'fraction':0}).raise_for_status()
    client.put(path,json={'completed':True,'fraction':1}).raise_for_status()
    assert client.get('/api/statistics?lifetime=true').json()['completed'] == 1
