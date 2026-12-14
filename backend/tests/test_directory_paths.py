from fastapi.testclient import TestClient
from uuid import uuid4


def test_nas_folder_labels_and_scan_target(tmp_path, monkeypatch):
    from app.main import create_app
    from app.worker import process_one
    home='/vol2/1000/个人兴趣爱好/理财'
    root=tmp_path/'library'
    more=tmp_path/'library2'
    root.mkdir()
    (more/'专题').mkdir(parents=True)
    (root/'笔记.txt').write_text('只扫描这里',encoding='utf8')
    (more/'专题'/'参考.md').write_text('# 另一个根目录',encoding='utf8')
    monkeypatch.setenv('LIBRARY_HOST_ROOT_1',home)
    monkeypatch.setenv('LIBRARY_HOST_ROOT_2',home+'资料')
    app=create_app(tmp_path/'data',[root,more],False)
    with TestClient(app,headers={'X-Requested-With':'NASReader'}) as c:
        token=(tmp_path/'data'/'setup-token.txt').read_text().strip()
        c.post('/api/auth/setup',json={'token':token,'password':uuid4().hex}).raise_for_status()
        roots=c.get('/api/filesystem').json()['directories']
        assert [r['display_path'] for r in roots]==[home,home+'资料']
        sub=c.get('/api/filesystem',params={'path':home+'资料/专题'}).raise_for_status().json()
        assert sub['display_path']==home+'资料/专题' and sub['parent']==str(more)
        assert c.get('/api/filesystem',params={'path':home+'其他'}).status_code==403
        saved=c.post('/api/directories',json={'path':roots[0]['path']}).raise_for_status().json()
        assert saved['display_path']==home and saved['name']=='理财'
        assert saved['path']==str(root)
        repeated=c.post('/api/directories',json={'path':home,'name':'另一个名字'}).json()
        assert repeated['existing'] and repeated['id']==saved['id']
        app.state.store.run("UPDATE directories SET name='library' WHERE id=?",(saved['id'],))
        assert c.get('/api/directories').json()[0]['name']=='理财'
        c.post('/api/jobs',json={'type':'scan','directory_id':saved['id']}).raise_for_status()
        assert process_one(app.state.store,[root,more])
        assert [b['title'] for b in c.get('/api/books').json()['books']]==['笔记']
