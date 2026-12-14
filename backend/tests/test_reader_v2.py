import json
import pytest
from fastapi import HTTPException
from app.mobile_sync import _position
from app.reading_map import page_starts
from test_app import client, upload


def test_reading_map_tracks_utf16_and_paragraph_boundaries(client):
    text='读'*479+'📚'+'书'*478+'\n\n第二页\n正文'
    book=upload(client,'读书.txt',text)
    path='/api/versions/'+book['versions'][0]['id']+'/reading-map'
    info=client.get(path).raise_for_status().json()
    assert info['starts']==[[0,0,0],[0,0,479],[0,1,0]]
    assert page_starts([(0,'字'*479),(1,'A\n\nB')])==[[0,0,0],[1,1,0]]
    assert page_starts([(0,'a'*480),(1,'b'*480)])==[[0,0,0],[1,0,0]]
    assert client.get('/api/versions/unknown/reading-map').status_code==404


def test_pdf_columns_resume_and_keep_legacy_position():
    old={'section':2,'mode':'original','scroll':128}
    assert json.loads(_position(old))==old
    current=dict(old,pdfView={'columns':2,'part':1,'ratio':.25})
    assert json.loads(_position(current))==current
    for wrong in [None,{'columns':2,'part':-1,'ratio':0},{'columns':2,'part':0,'ratio':1.2}]:
        with pytest.raises(HTTPException):
            _position(dict(old,pdfView=wrong))


def test_embedded_figure_alignment_does_not_rewrite_source_text(tmp_path):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject,DecodedStreamObject,NumberObject,DictionaryObject
    from test_structure import pdf_bytes
    from app.structure import _pdf_layout
    from app.library import extract
    import io
    source=PdfReader(io.BytesIO(pdf_bytes()))
    writer=PdfWriter()
    page=writer.add_page(source.pages[0])
    image=DecodedStreamObject()
    image.set_data(bytes([30,75,125]))
    for name,val in [('Type','XObject'),('Subtype','Image'),('ColorSpace','DeviceRGB')]:
        image[NameObject('/'+name)]=NameObject('/'+val)
    for name,val in [('Width',1),('Height',1),('BitsPerComponent',8)]:
        image[NameObject('/'+name)]=NumberObject(val)
    page['/Resources'][NameObject('/XObject')]=DictionaryObject({NameObject('/Im'):writer._add_object(image)})
    page['/Contents'].set_data(b'q 300 0 0 100 40 590 cm /Im Do Q\n'+page['/Contents'].get_data())
    path=tmp_path/'fig.pdf'
    writer.write(path)
    _,sections=extract(path,'pdf')
    result=_pdf_layout(path,sections,lambda:False,None)
    figure=next(item for item in result['sections']['0'] if 'figure' in item)
    assert figure['figure']==pytest.approx([40/600,110/800,.5,.125],abs=1e-5)
    assert 'A Subheading' in sections[0]['text']
