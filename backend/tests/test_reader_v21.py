from app.discovery import index_batch
from test_app import client, upload


def test_book_search_source_offsets_index_and_limits(client):
    book=upload(client,'索引.txt','第一章\n\n📖现金流现金流 %_ École\n\n'+'甲'*350)
    upload(client,'其他版本.txt','其他的现金流')
    path='/api/versions/'+book['versions'][0]['id']+'/search'
    def search(term):
        return client.post(path,json={'query':term}).raise_for_status().json()
    hits=search('现金流')
    assert [(m['paragraph'],m['offset'],m['length']) for m in hits]==[(1,2,3),(1,5,3)]
    while index_batch(client.app.state.store):
        pass
    assert search('现金流')==hits
    assert len(search('甲'))==300
    assert [hit['match'] for hit in search('%_')]==['%_']
    assert search('école')[0]['match']=='École'
    assert not search('其他的')
    assert client.post(path,json={'query':' '}).status_code==422
    assert client.post('/api/versions/missing/search',json={'query':'a'}).status_code==404


def test_markdown_navigation_preserves_source_coordinates(client):
    book=upload(client,'报告.md','# 财务\n\n~~~md\n[^x]: 样例\n~~~\n\n[^1]: 注释\n\n## 结尾 {#end}')
    path='/api/versions/'+book['versions'][0]['id']
    targets=client.get(path+'/reading-map').raise_for_status().json()['links']
    sections=client.get(path+'/content').json()['sections']
    assert [label for _,_,label in targets]==['# 财务','[^1]: 注释','## 结尾 {#end}']
    for section,paragraph,label in targets:
        assert list(filter(bool,sections[section]['text'].split('\n')))[paragraph]==label


def test_book_preferences_isolation_and_revert(client):
    path='/api/preferences'
    first,second=[upload(client,title+'.txt',title) for title in ('夏日','冬日')]
    a,b=[path+'/book/'+book['id'] for book in (first,second)]
    client.patch(path,json={'theme':'system','letterSpacing':.02}).raise_for_status()
    client.patch(a,json={'paragraphSpacing':1.4,'paperEffect':'book','fontWeight':500,'chapterInfo':'screens'}).raise_for_status()
    client.patch(path,json={'theme':'warm'}).raise_for_status()
    assert client.get(a).json()['values']['theme']=='system'
    assert client.get(b).json()=={'specific':False,'values':{'theme':'warm','letterSpacing':.02}}
    for key,bad in [('letterSpacing',.9),('fontWeight',999),('paragraphSpacing',0),('chapterInfo','abc')]:
        assert client.patch(a,json={key:bad}).status_code==400
    mobile='/api/mobile/state/'+first['versions'][0]['id']
    assert client.get(mobile).json()['bookPreferences']==client.get(a).json()['values']
    client.delete(a).raise_for_status()
    assert 'bookPreferences' not in client.get(mobile).json()
    assert client.get(a).json()==client.get(b).json()


def test_reading_font_options_and_device_fallback(client):
    for font in ['serif','sans','system','mono','local-'+'a'*32]:
        client.patch('/api/preferences',json={'font':font,'fontWeight':300}).raise_for_status()
        assert client.get('/api/preferences').json()['font']==font
    for old,new in [('round','sans'),('fang','serif'),('book','serif'),('kai','serif')]:
        client.patch('/api/preferences',json={'font':old,'fontWeight':700}).raise_for_status()
        assert client.get('/api/preferences').json()['font']==new
    for bad in ['local-', 'local-'+'f'*33, 'private.ttf', None]:
        assert client.patch('/api/preferences',json={'font':bad}).status_code==400
    assert client.get('/api/preferences').json()['font']=='serif'
