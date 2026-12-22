from test_app import client
from test_accounts import reader


def example():
    return dict(mode='advanced', landing='home',density='standard',view='grid',
                layout=dict(order=['resume','stats','topics','pinned','picks','daily','notes','list'],hidden=['list'],limit=6),
                groups=['topics','reading','shelves'],hiddenGroups=[],links=['reading','notes','wishlist'],
                navItems=['notes','favorite'],shortcuts=['add','filter'],tools=['bookmark','notes'],
                metrics=['month'],detailActions=['favorite'],card='shelf',download=True,recent=3,style='cards',
                picks='both',latest=6,notes=2,topics=['医学健康'],pinned=[])


def test_interface_account_scope_offline_conflict_and_recovery(client):
    url='/api/catalog/layout'
    user=reader(client,'layout_reader')
    def send(c,**values):
        return c.post(url,json=values).raise_for_status().json()
    assert send(client)['profile'] is None
    own=send(client,profile=example())
    assert send(user)['profile'] is None
    first=send(user,profile=dict(example(),mode='classic'))
    fresh=send(user,revision=first['revision'],profile=dict(example(),view='list'))
    stale=send(user,revision=first['revision'],profile=example())
    assert stale['conflict'] and stale['profile']['view']=='list'
    assert send(user)==fresh
    saved=send(user,revision=stale['revision'],profile=example())
    assert saved['profile']==example()
    assert send(client)==own
    assert user.post(url,json=dict(library='other')).status_code==409
    assert 'interface-layout' in user.get('/api/mobile/identity').json()['capabilities']


def test_invalid_layout_keeps_previous_profile(client):
    url='/api/catalog/layout'
    initial=client.post(url,json=dict(profile=example())).raise_for_status().json()
    for change in (dict(links=['reading']*3),dict(tools=['remove']),dict(pinned=['x'*1000]),
                   dict(layout=dict(example()['layout'],hidden=['list','picks','resume']))):
        bad=dict(example(),**change)
        assert client.post(url,json=dict(revision=initial['revision'],profile=bad)).status_code==422
    assert client.post(url,json={}).json()==initial
