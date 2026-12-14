import io
import json
import shutil
from pathlib import Path

from pypdf import PdfReader, PdfWriter

from test_app import client, upload


def test_paged_catalog_stable_sort_selection_and_recent(client):
    store=client.app.state.store
    with store.db() as db:
        for n in range(51):
            bid=f'{n:032x}'
            db.execute("INSERT INTO books(id,title,author,created,status) VALUES(?,?,?,?,?)",
                       (bid,f'第{n}本','ＡＢＣ' if n==40 else '作者','same','reading' if n==40 else 'to_read'))
            db.execute("INSERT INTO versions(id,book_id,format,path) VALUES(?,?,?,?)",
                       (bid,bid,'txt' if n==40 else 'pdf',f'/test/{n}.txt'))
            if n==40:db.execute("INSERT INTO progress VALUES(?,?,?)",(bid,'{"fraction":0.3}','2026-12-01'))
    ids=[f'{n:032x}' for n in range(51)]
    pages=[client.get('/api/catalog/page',params={'page':p}).raise_for_status().json() for p in (1,2,3)]
    assert [len(p['books']) for p in pages]==[24,24,3]
    assert [b['id'] for p in pages for b in p['books']]==ids
    assert client.get('/api/catalog/page?q=abc&fmt=txt&status=reading').json()['books'][0]['id']==ids[40]
    assert client.get('/api/catalog/summary').json()['recent'][0]['id']==ids[40]
    client.post('/api/books/remove',json={'book_ids':[ids[40]]}).raise_for_status()
    assert client.get('/api/catalog/page?scope=removed').json()['books'][0]['id']==ids[40]
    selection=client.post('/api/catalog/pick',json={'ids':[ids[-1],ids[40],ids[0]]}).raise_for_status()
    assert [row['id'] for row in selection.json()['books']]==[ids[-1],ids[0]]


def test_statistics_single_book_midnight_and_timezones(client):
    book=upload(client);other=upload(client,'other.txt','another book')
    bid=book['id'];vid=book['versions'][0]['id']
    with client.app.state.store.db() as db:
        db.execute('INSERT INTO intervals VALUES(?,?,?,?,?,?)',
                   ('cross',bid,vid,'2026-12-01T15:59:55Z','2026-12-01T16:00:10Z',1))
        db.execute('INSERT INTO intervals VALUES(?,?,?,?,?,?)',
                   ('repeat',bid,vid,'2026-12-02T00:00:05+08:00','2026-12-02T00:00:15+08:00',2))
        for n,stamp in enumerate(['2026-12-01T16:00:00Z','2026-12-03T00:00:00+08:00']):
            db.execute('INSERT INTO exposures VALUES(?,?,?,?,?)',(vid,str(n),bid,100,stamp))
    result=client.get('/api/statistics',params={'book_id':bid,'start':'2026-12-02','end':'2026-12-02'}).json()
    assert result['seconds']==15 and result['words']==100
    assert result['titles']=={bid:book['title']} and other['id'] not in result['titles']
    assert [row['book_id'] for row in result['coverage']]==[bid]


def test_chunked_content_includes_only_requested_structure(client):
    book=upload(client,text='\n'.join(f'第{i}章 标题\n正文内容。' for i in range(1,12)))
    version=book['versions'][0]
    from app.structure import layout_source_key
    structure={'outline':[{'section':0,'label':'开始'}],'sections':{'5':[{'kind':'heading'}]}}
    client.app.state.store.run('INSERT OR REPLACE INTO layouts VALUES(?,?,?)',
        (version['id'],layout_source_key(version),json.dumps(structure)))
    path='/api/versions/'+version['id']+'/content?structure=true'
    parts=[client.get(path+f'&start={n}&limit=4').raise_for_status().json() for n in (0,4,8)]
    assert parts[0]['total']==11 and parts[0]['outline']==structure['outline']
    assert parts[1]['sections'][1]['structure']==structure['sections']['5']
    assert sum((p['sections'] for p in parts),[])==client.get(path).json()['sections']


def test_restore_preflight_isolated_snapshot_and_rollback(client,monkeypatch):
    from app import restore_jobs
    original=upload(client)
    body=client.get('/api/backup').json()
    body['tables']['books'].append({**body['tables']['books'][0],'id':'a'*32,'title':'另一册'})
    def check():
        result=client.post('/api/restore/preview',files={'file':('backup.json',json.dumps(body),'application/json')})
        path='/api/restore/'+result.raise_for_status().json()['attempt']
        plan=client.get(path).json()
        assert plan['state']=='ready' and plan['books']==1
        return path
    def titles():return {b['title'] for b in client.get('/api/books').json()['books']}
    path=check()
    assert titles()=={original['title']}
    client.delete(path).raise_for_status()
    assert client.post(path+'/apply').status_code==404
    path=check()
    with monkeypatch.context() as patch:
        def full(*args):raise OSError('no space')
        patch.setattr(restore_jobs,'write_snapshot',full)
        client.post(path+'/apply').raise_for_status()
        assert client.get(path).json()['state']=='failed' and titles()=={original['title']}
    path=check()
    client.post(path+'/apply').raise_for_status()
    assert client.get(path).json()['state']=='done'
    assert titles()=={original['title'],'另一册'}
    assert client.post(path+'/apply').status_code==409
    assert len(client.get('/api/restore/previous').json()['tables']['books'])==1
    result=client.post('/api/restore/preview',files={'file':('same.json',json.dumps(body))})
    second='/api/restore/'+result.json()['attempt']
    assert client.get(second).json()['books']==0
    client.post(second+'/apply').raise_for_status()
    assert len(client.get('/api/books').json()['books'])==2


def test_changed_preview_rolls_back_merge_and_preserves_newer_book(client):
    upload(client)
    body=client.get('/api/backup').json()
    body['tables']['books'].extend([{**body['tables']['books'][0],'id':letter*32,'title':letter}
                                   for letter in ('e','f')])
    response=client.post('/api/restore/preview',files={'file':('preview.json',json.dumps(body))})
    path='/api/restore/'+response.json()['attempt']
    assert client.get(path).json()['books']==2
    store=client.app.state.store
    store.run('INSERT INTO books(id,title) VALUES(?,?)',('e'*32,'newer'))
    client.post(path+'/apply').raise_for_status()
    assert client.get(path).json()['state']=='failed'
    assert not store.one('SELECT id FROM books WHERE id=?',('f'*32,))
    assert store.one('SELECT title FROM books WHERE id=?',('e'*32,))['title']=='newer'


def test_ocr_resumes_skips_completed_and_prioritizes_current_page(client,monkeypatch):
    from app.worker import process_one,recover
    from app import ocr_batches
    store=client.app.state.store
    writer=PdfWriter()
    for n in range(16):writer.add_blank_page(width=200+n,height=200)
    raw=io.BytesIO();writer.write(raw)
    book=client.post('/api/upload',files={'file':('multi.pdf',raw.getvalue(),'application/pdf')}).json()
    vid=book['versions'][0]['id']
    assert process_one(store,[])
    store.run("UPDATE pages SET text='已有原文' WHERE version_id=? AND n=13",(vid,))
    client.put('/api/progress/'+vid,json={'section':14,'fraction':.93}).raise_for_status()
    data={'type':'ocr','version_id':vid}
    job=client.post('/api/jobs',json=data).json()['id']
    assert client.post('/api/jobs',json=data).json()['id']==job
    calls=[]
    class Fake:
        returncode=0
        def __init__(self,command,**kwargs):
            calls.append([int(p.mediabox.width)-199 for p in PdfReader(command[-2]).pages])
            shutil.copyfile(command[-2],command[-1])
        def poll(self):return 0
    monkeypatch.setattr(ocr_batches.shutil,'which',lambda exe:'test')
    monkeypatch.setattr(ocr_batches.subprocess,'Popen',Fake)
    assert process_one(store,[])
    assert 15 in calls[0] and 14 not in calls[0]
    feed=f'/api/versions/{vid}/ocr'
    result=client.get(feed).raise_for_status().json()
    assert result['batch']==0 and [r['n']+1 for r in result['sections']]==calls[0]
    assert store.one('SELECT progress FROM jobs WHERE id=?',(job,))['progress']==13
    store.run("UPDATE jobs SET status='running' WHERE id=?",(job,))
    recover(store)
    assert process_one(store,[])
    result=store.one('SELECT status,detail FROM jobs WHERE id=?',(job,))
    assert result['status']=='done',result
    last=client.get(feed,params={'job':job,'after':0}).json()
    assert last['job']['status']=='done' and last['batch']==1
    assert [r['n']+1 for r in last['sections']]==calls[1]
    assert sorted(sum(calls,[]))==[n for n in range(1,17) if n!=14]
    version=store.one('SELECT * FROM versions WHERE id=?',(vid,))
    assert len(PdfReader(version['derived']).pages)==16
    assert Path(version['path']).read_bytes()==raw.getvalue()
