from test_app import client
from test_accounts import reader

ADMIN='/api/announcements'
INBOX='/api/catalog/messages'


def inbox(client,**kwargs):
    data={'platform':'windows','version':'1.3.1',**kwargs}
    return client.post(INBOX,json=data).raise_for_status().json()


def test_publication_delivery_edits_and_retraction(client):
    first=reader(client,'一')
    second=reader(client,'二')
    item={'title':'提醒','body':'新书','priority':'important','recipients':['一']}
    command=dict(action='publish',content=item)
    assert first.post(ADMIN,json=command).status_code==403
    assert second.post(ADMIN,json={'action':'list'}).status_code==403
    key=client.post(ADMIN,json=command).raise_for_status().json()['id']
    assert not inbox(second)['items']
    msg=inbox(first)['items'][0]
    assert msg['id']==key and 'recipients' not in msg
    read='local:'+key+':1'
    assert inbox(first,read=[read])['read']==[read]
    assert not inbox(second)['read']
    assert first.post(INBOX,json={'platform':'windows','version':'1.3.1','library':'wrong'}).status_code==409
    edit=dict(command,id=key,revision=1,content=dict(item,recipients=[],body='修订后'))
    client.post(ADMIN,json=edit).raise_for_status()
    assert client.post(ADMIN,json=edit).status_code==409
    assert inbox(second)['items'][0]['revision']==2
    assert 'local:'+key+':2' not in inbox(first)['read']
    client.post(ADMIN,json=dict(action='withdraw',id=key,revision=2)).raise_for_status()
    assert not inbox(first)['items']
    assert client.post(ADMIN,json={'action':'list'}).json()[0]['withdrawn']


def test_targeting_and_time_boundaries(client,monkeypatch):
    from app import announcements
    from types import SimpleNamespace
    now=[1800000000]
    monkeypatch.setattr(announcements,'time',SimpleNamespace(time=lambda:now[0]))
    start=now[0]*1000+1000
    payload=dict(title='消息',body='内容',platforms=['android'],minimum='1.3.1',maximum='1.3.10',start=start,end=start+2000)
    for invalid in [dict(end=start),dict(maximum='1.2.0'),dict(recipients=['不存在']),dict(image='https://invalid.invalid/p.png')]:
        assert client.post(ADMIN,json=dict(action='publish',content={**payload,**invalid})).status_code==422
    client.post(ADMIN,json=dict(action='publish',content=payload)).raise_for_status()
    assert not inbox(client,platform='android')['items']
    now[0]+=1
    assert not inbox(client)['items']
    assert not inbox(client,platform='android',version='1.2.9')['items']
    assert inbox(client,platform='android',version='1.3.9')['items']
    assert not inbox(client,platform='android',version='1.3.11')['items']
    now[0]+=2
    assert not inbox(client,platform='android')['items']
