from app.library import markdown_parts
from test_app import client, upload


def test_semantic_sections_preserve_fenced_comments_and_long_tables(client):
    source = '# 报告\n\n~~~sh\n# 非标题\ncat file\n~~~\n\n说明\n## 财务表\n'
    source += '|年度|数值|\n|---|---|\n' + '|2025|1283|\n'*2500 + '\n## 结论\n说明'
    parts = list(markdown_parts(source))
    assert len(parts) == 3 and ''.join(parts) == source
    assert len(parts[1]) > 24000
    book = upload(client,'年度.md',source)
    path = '/api/versions/'+book['versions'][0]['id']
    assert [section['text'] for section in client.get(path+'/content').json()['sections']] == parts
    assert [ref[2] for ref in client.get(path+'/reading-map').json()['links']] == ['# 报告','## 财务表','## 结论']


def test_old_chapter_window_can_start_inside_fence(client):
    book = upload(client,'旧书.md','# 旧版\n## 备注\n## 正文')
    vid = book['versions'][0]['id']
    with client.app.state.store.db() as db:
        for n,text in enumerate(['# 旧版\n~~~python\n','# 备注\npass\n~~~\n','## 正文\n阅读']):
            db.execute('UPDATE pages SET text=? WHERE version_id=? AND n=?',(text,vid,n))
    path='/api/versions/'+vid
    part=client.get(path+'/content?structure=true&start=1&limit=1').raise_for_status().json()
    assert part['sections'][0]['fenceStart']=='~~~'
    assert client.get(path+'/reading-map').json()['continuations']==[1]


def test_independent_epub_palette_and_paper_settings_roundtrip(client):
    data={'chapterPage':True,'runningHead':True,'epubColors':'reader','epubTypography':'publisher'}
    client.patch('/api/preferences',json=data).raise_for_status()
    assert client.get('/api/preferences').json()==data
    assert client.patch('/api/preferences',json={'runningHead':'true'}).status_code==400
    assert client.patch('/api/preferences',json={'epubColors':'custom'}).status_code==400
