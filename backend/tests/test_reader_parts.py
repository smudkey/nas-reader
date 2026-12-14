import base64
import io
from uuid import uuid4
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter

from test_app import client


def test_web_reads_individual_pages_and_android_can_download_original(client):
    pdf = io.BytesIO()
    with PdfWriter() as writer:
        writer.add_blank_page(220, 300)
        writer.add_blank_page(310, 420)
        writer.add_attachment('extra.dat', b'only-in-the-archive')
        writer.write(pdf)
    book = client.post('/api/upload',files={'file':('demo.pdf',pdf.getvalue())}).raise_for_status().json()
    path = '/api/versions/'+book['versions'][0]['id']
    login = dict(username='reader',password=uuid4().hex)
    client.post('/api/accounts',json=login).raise_for_status()
    for mode in ['browser','android']:
        with TestClient(client.app,headers={'X-Requested-With':'NASReader'}) as account:
            account.post('/api/auth/login',json=login,headers={
                'User-Agent':'Mozilla/5.0' if mode=='browser' else 'Dalvik/2.1.0'
            }).raise_for_status()
            part = account.get(path+'/reader/page?page=2').raise_for_status()
            assert 'content-disposition' not in part.headers
            leaf = base64.b64decode(part.json()['data'])
            assert b'only-in-the-archive' not in leaf
            with PdfReader(io.BytesIO(leaf)) as view:
                assert len(view.pages)==1 and view.pages[0].mediabox.width==310
            assert account.get(path+'/reader/page?page=3').status_code==404
            assert account.get(path+'/reader/spine').status_code==404
            raw = account.get(path+'/file?original=true',headers={'Accept-Encoding':'identity'})
            if mode=='android':
                assert raw.content==pdf.getvalue()
            else:
                assert raw.status_code==403
                assert account.get(path+'/file',headers={'Range':'bytes=0-7'}).status_code==403
    assert client.get(path+'/file',headers={'Sec-Fetch-Dest':'document'}).status_code==403
