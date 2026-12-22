import pytest

from test_app import client, upload
from test_accounts import reader


def home(user):
    return user.get('/api/catalog/summary').raise_for_status().json()


def test_shared_topic_private_queue_and_smart_filters(client):
    a=upload(client,'智能体组织.txt','管理')['id']
    b=upload(client,'图解 Agent Skills.txt','技术')['id']
    other=reader(client,'topic_reader')
    items=[dict(id=a,topic='商业管理',tags=['智能体']),dict(id=b,topic='AI 与编程',tags=['AI Agent'])]
    assert other.post('/api/catalog/assign',json=dict(items=items)).status_code==403
    client.post('/api/catalog/assign',json=dict(items=items)).raise_for_status()
    assert home(other)['unsorted']==0
    assert other.get('/api/catalog/page',params=dict(tag='Agent')).json()['total']==2
    for term in ('Agent','智能体','AI Agent'):
        assert other.get('/api/catalog/page',params=dict(q=term)).json()['total']==2
        assert other.post('/api/smart-shelves',json=dict(action='match',rule=dict(name='别名',keyword=term))).json()['total']==2
    cross=other.get('/api/catalog/page',params=dict(tag='智能体',topic='商业管理')).json()
    assert cross['topicCounts']=={'商业管理':1,'AI 与编程':1} and cross['total']==1
    assert other.get('/api/catalog/page',params=dict(topic='商业管理',tag='智能体')).json()['books'][0]['id']==a
    queue=dict(expected=[],ids=[b,a])
    saved=other.post('/api/catalog/queue',json=queue).raise_for_status().json()
    assert [r['id'] for r in saved['nextBooks']]==[b,a]
    assert other.post('/api/catalog/queue',json=queue).status_code==409
    assert home(client)['nextBooks']==[]
    rule=dict(name='专题',topic='AI 与编程',tag='智能体',status='to_read')
    other.post('/api/smart-shelves',json=dict(action='save',rule=rule)).raise_for_status()
    client.post('/api/catalog/topics',json=dict(action='rename',name='AI 与编程',target='计算机')).raise_for_status()
    rule=other.post('/api/smart-shelves',json=dict(action='list')).json()['items'][0]['rule']
    assert rule['topic']=='计算机'
    def matches():
        return other.post('/api/smart-shelves',json=dict(action='match',rule=rule)).raise_for_status().json()['total']
    assert matches()==1
    other.patch('/api/books/'+b,json=dict(status='reading')).raise_for_status()
    assert matches()==0
    assert [r['id'] for r in home(other)['nextBooks']]==[a]
    assert other.get('/api/shelves').json()==[]
    assert home(other)['nextShelf']==saved['nextShelf']
    assert [row['id'] for row in other.post('/api/catalog/pick',json={'ids':[b,a]}).json()['books']]==[b,a]
    client.post('/api/catalog/topics',json=dict(action='merge',name='商业管理',target='计算机')).raise_for_status()
    assert next(t for t in home(other)['topics'] if t['name']=='计算机')['count']==2


def test_atomic_suggestions_and_old_backup(client):
    a=upload(client)['id']
    old=client.get('/api/backup').json()
    del old['tables']['books'][0]['topic']
    assert client.post('/api/restore',json=old).status_code==200
    item=dict(id=a,topic='投资理财',tags=['基金'])
    assert client.post('/api/catalog/assign',json={'items':[item,dict(item,id='missing')]}).status_code==409
    assert home(client)['unsorted']==1
    client.patch('/api/books/'+a,json={'topic':'医学健康'}).raise_for_status()
    result=client.post('/api/catalog/assign',json={'only_missing':True,'items':[item]}).json()
    assert result['changed']==0
    assert client.get('/api/books/'+a).json()['topic']=='医学健康'
    assert client.get('/api/backup').json()['tables']['books'][0]['topic']=='医学健康'
    client.post('/api/books/remove',json={'book_ids':[a]}).raise_for_status()
    assert not sum(t['count'] for t in home(client)['topics'])


def test_trial_and_version_suggestions_are_bounded_and_read_only(client):
    a=upload(client,'投资：入门.txt','第一种格式')['id']
    b=upload(client,'投资 入门.txt','第二种格式')['id']
    # Explicitly opt the two auto-classified editions back into the trial queue.
    for bid in (a,b):
        assert client.get('/api/books/'+bid).json()['topic']=='投资理财'
        client.patch('/api/books/'+bid,json={'topic':''}).raise_for_status()
    for i in range(29):
        upload(client,f'样本{i}.txt',f'第{i}本')
    client.post('/api/shelves',json={'name':'投资基础','book_ids':[a]}).raise_for_status()
    before=home(client)
    trial=client.get('/api/catalog/trial').raise_for_status().json()
    more=client.get('/api/catalog/trial?page=2').json()
    assert len(trial['books'])==30 and len(more['books'])==1
    hints={book['id']:book['hints'] for book in trial['books']+more['books']}
    assert len(hints)==31 and '投资基础' in hints[a]
    matches=client.get('/api/catalog/versions/'+a).raise_for_status().json()
    assert [row['id'] for row in matches['books']]==[b]
    assert home(client)==before
    other=reader(client,'trial_reader')
    assert other.get('/api/catalog/trial').status_code==403
    assert other.get('/api/catalog/versions/'+a).status_code==403


def test_pinned_shelves_are_private_and_recompute_after_import(client):
    path='/api/smart-shelves'
    rule=dict(name='理财待读',topic='投资理财',status='to_read',pinned=True)
    def save(who,name):
        return who.post(path,json=dict(action='save',rule=dict(rule,name=name)))
    for name in ('甲','乙','丙'):
        save(client,name).raise_for_status()
    assert save(client,'丁').status_code==409
    other=reader(client,'pin_reader')
    save(other,'私有').raise_for_status()
    assert len(other.post(path,json=dict(action='list')).json()['items'])==1
    def size():
        return client.post(path,json=dict(action='match',rule=rule)).json()['total']
    assert size()==0
    bid=upload(client)['id']
    client.patch('/api/books/'+bid,json=dict(topic='投资理财')).raise_for_status()
    assert size()==1
    client.patch('/api/books/'+bid,json=dict(status='finished')).raise_for_status()
    assert size()==0


def test_topic_icons_follow_rename_and_order_but_not_merge(client):
    endpoint='/api/catalog/topics'
    def change(**body):
        client.post(endpoint,json=body).raise_for_status()
        return {t['name']:t.get('icon') for t in home(client)['topics']}
    other=reader(client,'topic_icon_reader')
    change(action='create',target='旅行摄影',icon='photo')
    assert other.post(endpoint,json=dict(action='icon',name='旅行摄影',icon='travel')).status_code==403
    assert next(t for t in home(other)['topics'] if t['name']=='旅行摄影')['icon']=='photo'
    icons=change(action='rename',name='旅行摄影',target='游记')
    assert icons['游记']=='photo' and '旅行摄影' not in icons
    assert change(action='order',order=list(reversed(icons)))['游记']=='photo'
    assert change(action='icon',name='游记',icon='travel')['游记']=='travel'
    change(action='icon',name='科学通识',icon='study')
    assert change(action='merge',name='游记',target='科学通识')['科学通识']=='study'
    assert change(action='create',target='游记')['游记'] is None
    assert change(action='icon',name='科学通识',icon='')['科学通识'] is None
    assert client.post(endpoint,json=dict(action='icon',name='不存在',icon='tag')).status_code==409


@pytest.mark.parametrize('desktop', [False, True])
def test_local_import_only_assigns_confident_new_books(client, monkeypatch, desktop):
    from app import library
    from app.auto_topic import classify, evidence
    from app.topics import DEFAULTS
    monkeypatch.setattr(library, 'DESKTOP', desktop)
    def assigned(name, text):
        bid=upload(client,name,text)['id']
        return client.get('/api/books/'+bid).json()['topic']
    assert assigned('Python编程入门.md','示例')=='AI 与编程'
    assert assigned('第三册.txt','证券、债券和股票市场的投资方法')=='投资理财'
    assert assigned('未命名.txt','我在书架上看见一本投资方面的书。')==''
    assert assigned('投资与心理.txt','概述')==''
    client.post('/api/catalog/topics',json={'action':'create','target':'天台园艺'}).raise_for_status()
    assert assigned('天台园艺实用指南.md','小空间')=='天台园艺'
    assert classify(DEFAULTS,evidence('book',{'subject':'临床医学'},[]))=='医学健康'
    bid=upload(client,'投资理财.txt','这是一个例子')['id']
    client.patch('/api/books/'+bid,json={'topic':''}).raise_for_status()
    assert assigned('投资理财.txt','这是一个例子')==''


def test_scan_and_metadata_classification_and_reader_permissions(client,tmp_path):
    from app.library import import_file
    from pypdf import PdfWriter
    store=client.app.state.store
    root=tmp_path/'library'
    root.mkdir(exist_ok=True)
    file=root/'第三卷.pdf'
    pdf=PdfWriter()
    pdf.add_blank_page(width=220,height=300)
    pdf.add_metadata({'/Subject':'医学健康'})
    pdf.write(file)
    bid=import_file(store,file,[root])
    assert client.get('/api/books/'+bid).json()['topic']=='医学健康'
    assert reader(client,'topic_guest').patch('/api/books/'+bid,json={'topic':'投资理财'}).status_code==403
    client.patch('/api/books/'+bid,json={'topic':'商业管理'}).raise_for_status()
    assert import_file(store,file,[root])==bid
    assert client.get('/api/books/'+bid).json()['topic']=='商业管理'


def test_scan_waits_for_text_and_honours_manual_override(client,tmp_path):
    from app.library import import_file
    from app.pdf_text_sync import fill_missing_pages
    from pypdf import PdfWriter
    store=client.app.state.store
    root=tmp_path/'library'
    root.mkdir(exist_ok=True)
    for i, manual in enumerate([None,'','商业管理']):
        file=root/f'scan{i}.pdf'
        pdf=PdfWriter()
        pdf.add_blank_page(width=210+i,height=320)
        pdf.write(file)
        bid=import_file(store,file,[root])
        book=client.get('/api/books/'+bid).json()
        assert not book['topic']
        if manual is not None:
            client.patch('/api/books/'+bid,json={'topic':manual}).raise_for_status()
        with store.db() as db:
            fill_missing_pages(db,book['versions'][0]['id'],[(1,'','股票证券投资和债券基金')])
        assert client.get('/api/books/'+bid).json()['topic']==('投资理财' if manual is None else manual)


def test_mobile_vocabulary_matches_server():
    from pathlib import Path
    from app.auto_topic import VOCAB
    import json
    path=Path(__file__).resolve().parents[2]/'mobile/src/topic-vocabulary.json'
    if path.exists():
        assert json.loads(path.read_text('utf8'))==VOCAB


def test_auto_topic_cursor_processes_all_active_pending_and_preserves_choices(client):
    from app.storage import now
    endpoint='/api/catalog/auto-topics'
    store=client.app.state.store
    with store.db() as db:
        db.executemany("INSERT INTO books(id,title,updated) VALUES(?,?,?)",
                       [(f'{i:032x}',f'基金指南 {i}',now()) for i in range(71)])
        db.execute("INSERT INTO removed_books VALUES(?,?)",(f'{0:032x}',now()))
        db.execute("UPDATE books SET topic='商业管理' WHERE id=?",(f'{1:032x}',))
        db.execute("UPDATE books SET title='投资与心理' WHERE id=?",(f'{2:032x}',))
        db.execute("UPDATE books SET title='无题',description='算法编程和数据库' WHERE id=?",(f'{3:032x}',))
    assert reader(client,'autotopic_reader').post(endpoint,json={}).status_code==403
    assert client.post(endpoint,json={'library':'not-this-library'}).status_code==409
    after='';changed=0;processed=0
    for _ in range(4):
        result=client.post(endpoint,json={'after':after}).raise_for_status().json()
        changed+=result['changed']
        processed+=result['processed']
        after=result['after']
        if not after:
            break
    assert after is None and (processed,changed,result['remaining'])==(69,68,1)
    assert [r['topic'] for r in store.rows("SELECT topic FROM books ORDER BY id LIMIT 4")]==['','商业管理','','AI 与编程']
    assert client.post(endpoint,json={}).json()['changed']==0
    assert home(client)['unsorted']==1


def test_auto_topics_use_existing_page_text_and_never_reopen_files(client):
    from pathlib import Path
    a=upload(client,'第三册.txt','证券、股票、基金与债券')['id']
    client.patch('/api/books/'+a,json={'topic':''}).raise_for_status()
    path=client.get('/api/books/'+a).json()['versions'][0]['path']
    Path(path).rename(Path(path).with_suffix('.detached'))
    assert client.post('/api/catalog/auto-topics',json={}).json()['changed']==1
    assert client.get('/api/books/'+a).json()['topic']=='投资理财'
