from datetime import date

from test_app import client, upload
from test_accounts import reader
from app.home import metrics, reviews


def query(user, section, **kwargs):
    return user.post('/api/catalog/home',json=dict(section=section,**kwargs)).raise_for_status().json()


def test_recommendations_private_readable_unique_and_bounded(client):
    books=[upload(client,f'书{i}.txt',f'第{i}本') for i in range(15)]
    other=reader(client,'other_home')
    b=books[0]
    client.patch('/api/books/'+b['id'],json=dict(status='finished')).raise_for_status()
    other.patch('/api/books/'+b['id'],json=dict(favorite=True)).raise_for_status()
    client.patch('/api/books/'+books[1]['id'],json=dict(status='reading')).raise_for_status()
    client.post('/api/books/remove',json={'book_ids':[books[2]['id']]}).raise_for_status()
    client.app.state.store.run('UPDATE versions SET available=0 WHERE book_id=?',(books[3]['id'],))
    page=query(client,'recommend')
    first={r['id'] for r in page['books']}
    assert page['more'] and len(first)==10
    assert not first.intersection(r['id'] for r in books[:4])
    assert len(first|{r['id'] for r in query(client,'recommend',batch=1)['books']})==11
    assert len(query(other,'recommend',limit=4)['books'])==4
    assert query(other,'recommend')['books'][0]['id']==b['id']
    assert query(client,'stats')['year']==1 and query(other,'stats')['year']==0
    assert other.post('/api/catalog/home',json=dict(section='stats',library='stale')).status_code==409
    assert client.post('/api/catalog/home',json=dict(section='latest',limit=1000)).status_code==422
    assert not client.get('/api/shelves').json()


def test_important_only_and_daily_respect_ownership_and_removed_books(client):
    b=upload(client)
    other=reader(client,'home_notes')
    note=other.post('/api/notes',json=dict(book_id=b['id'],version_id=b['versions'][0]['id'],
                kind='annotation',important=True,note='个人想法'*500)).raise_for_status().json()
    assert query(client,'review')==dict(entry=None,featured=[],total=0)
    first=query(other,'review')
    assert first['entry']['id']==note['id'] and not first['featured']
    assert first['entry']['readable']==b['versions'][0]['id']
    assert len(first['entry']['note'])<=320
    only=query(other,'review',include_daily=False)
    assert only['entry'] is None and only['featured'][0]['id']==note['id']
    client.post('/api/books/remove',json=dict(book_ids=[b['id']])).raise_for_status()
    assert query(other,'review')['total']==0


def test_calendar_rollover_overlap_streak_and_daily_rotation(client):
    b=upload(client)
    for i in range(2):
        client.post('/api/notes',json=dict(book_id=b['id'],kind='highlight',quote=str(i))).raise_for_status()
    with client.app.state.store.db() as db:
        db.execute("UPDATE notes SET created='2025-03-01T00:00:00Z'")
        for i,(start,end) in enumerate([('15:59:50','16:00:20'),('16:00:05','16:00:35'),('16:00:35','16:01:00')]):
            db.execute("INSERT INTO intervals VALUES(?,?,?,?,?,?)",(str(i),b['id'],b['versions'][0]['id'],
                        '2025-03-31T'+start+'Z','2025-03-31T'+end+'Z',i))
        for i,stamp in enumerate(['2025-03-31T16:00:00Z','2025-03-31T16:00:02Z']):
            db.execute("INSERT INTO reading_completions VALUES(?,?,?)",(str(i),b['id'],stamp))
        today=date(2025,4,1)
        assert metrics(db,today)==dict(minutes=1,streak=2,month=1,year=1)
        assert metrics(db,date(2025,4,3))['streak']==0
        assert reviews(db,today)['entry']['id']!=reviews(db,date(2025,4,2))['entry']['id']
