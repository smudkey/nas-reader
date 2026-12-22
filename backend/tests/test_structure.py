"""Original document styles must never change existing annotation coordinates."""
import io
import json
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject


@pytest.fixture
def client(tmp_path):
    from app.main import create_app
    app = create_app(tmp_path / 'data', [tmp_path / 'library'], False)
    with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as client:
        token = (app.state.store.root / 'setup-token.txt').read_text().strip()
        client.post('/api/auth/setup', json={'token': token, 'password': 'secure-layout-password'})
        yield client


def test_cached_pdf_visuals_distinguish_white_paint_and_labelled_square_images():
    from app.structure import supplement_pdf_visuals
    writer = PdfWriter()
    image = DecodedStreamObject()
    image[NameObject('/Subtype')] = NameObject('/Image')
    image.set_data(b'\x00')
    ref = writer._add_object(image)
    for data in [b'q 1 1 1 rg 0 0 600 800 re f Q', b'0 0 10 10 re f',
                 b'480 0 0 640 60 80 cm /Pic Do',
                 b'72 0 0 72 264 650 cm /Pic Do',
                 b'72 0 0 72 264 70 cm /Pic Do', b'', b'72 0 0 72 20 650 cm /Pic Do']:
        page = writer.add_blank_page(width=600, height=800)
        page[NameObject('/Resources')] = DictionaryObject({
            NameObject('/XObject'): DictionaryObject({NameObject('/Pic'): ref})})
        stream = DecodedStreamObject()
        stream.set_data(data)
        page[NameObject('/Contents')] = writer._add_object(stream)
    raw = io.BytesIO()
    writer.write(raw)
    sections = [{'n': n, 'text': text} for n, text in enumerate(
        ['', '', '', '扫码看视频', '正文', '扫码看视频', '扫码看视频'])]
    layout = {'sections': {str(i): [{'paragraph': 0, 'pdfBox': [.44, y, .12, .02]}]
                           for i, y in [(3, .21), (5, .10), (6, .21)]}}
    supplement_pdf_visuals(io.BytesIO(raw.getvalue()), sections, layout)
    styles = layout['sections']
    assert styles['0'][0]['pdfLeaf'] == 'blank'
    assert not styles['1']
    assert styles['2'][0]['pdfLeaf'] == 'visual'
    assert styles['3'][0]['figure'] == [.44, .0975, .12, .09]
    assert styles['5'][0]['figurePrevious'] and styles['5'][0]['figure'] == [.44, .8225, .12, .09]
    assert 'figure' not in styles['6'][0]


def pdf_bytes():
    writer = PdfWriter()
    page = writer.add_blank_page(width=600, height=800)
    font = DictionaryObject({NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})
    page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): writer._add_object(font)})})
    stream = DecodedStreamObject()
    stream.set_data(b'BT /F1 24 Tf 40 740 Td (Chapter One) Tj ET\n'
                    b'BT /F1 12 Tf 40 680 Td (The first body line continues) Tj ET\n'
                    b'BT /F1 12 Tf 40 665 Td (onto this second body line.) Tj ET\n'
                    b'BT /F1 12 Tf 64 620 Td (Another paragraph begins after a gap.) Tj ET\n'
                    b'BT /F1 18 Tf 40 570 Td (A Subheading) Tj ET\n'
                    b'BT /F1 12 Tf 40 540 Td (A sufficiently long body paragraph follows.) Tj ET\n')
    page[NameObject('/Contents')] = writer._add_object(stream)
    parent = writer.add_outline_item(title='Chapter One', page_number=0)
    writer.add_outline_item(title='A Subheading', page_number=0, parent=parent)
    raw = io.BytesIO(); writer.write(raw)
    return raw.getvalue()


def epub_bytes():
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, 'w') as archive:
        archive.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>')
        archive.writestr('OPS/book.opf', '''<package xmlns="http://www.idpf.org/2007/opf"><metadata/><manifest>
        <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
        <item id="css" href="style.css" media-type="text/css"/>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        </manifest><spine><itemref idref="chapter"/></spine></package>''')
        archive.writestr('OPS/style.css', 'body { font-size: 16px; } h1 { font-size: 2em; margin-bottom: 1em; } p { margin-bottom: .75em; } .intro { font-size: 125%; margin-top: 2em; text-indent: 2em; }')
        archive.writestr('OPS/chapter.xhtml', '''<html><head><title>Book title</title><link rel="stylesheet" href="style.css"/></head><body>
        <h1 id="chapter">Chapter <span>One</span></h1>
        <p class="intro">First <span>nested</span> paragraph.</p>
        <h2 id="sub" style="font-size: 1.5em">Subheading</h2>
        <blockquote>A quoted thought.</blockquote><ul><li>List item</li></ul><pre>code sample</pre>
        </body></html>''')
        archive.writestr('OPS/nav.xhtml', '''<html xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>
        <li><a href="chapter.xhtml#chapter">Native chapter label</a><ol><li><a href="chapter.xhtml#sub">Native subtitle</a></li></ol></li>
        </ol></nav></body></html>''')
    return raw.getvalue()


def upload(client, payload, name):
    response = client.post('/api/upload', files={'file': (name, payload)})
    assert response.status_code == 200, response.text
    return response.json()['versions'][0]['id']


def run_worker(client):
    from app.worker import process_one
    return process_one(client.app.state.store, client.app.state.roots)


def test_pdf_native_fonts_bookmarks_and_spacing_align_with_unchanged_index(client):
    vid = upload(client, pdf_bytes(), 'typeset.pdf')
    original = client.get(f'/api/versions/{vid}/content').json()
    assert set(original) == {'version', 'sections'}
    assert set(original['sections'][0]) == {'n', 'title', 'text'}
    pending = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert pending.get('layout_pending') is True
    assert run_worker(client)
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert content['layout_pending'] is False
    assert content['sections'][0]['text'] == original['sections'][0]['text']
    styles = {s['paragraph']: s for s in content['sections'][0]['structure']}
    assert styles[0]['kind'] == 'heading' and styles[0]['fontScale'] == 2
    assert styles[4]['kind'] == 'heading' and styles[4]['level'] > styles[0]['level']
    assert 'kind' not in styles[1] and styles[1]['fontScale'] == 1
    assert styles[2]['joinPrevious'] is True and styles[2]['group'] == styles[1]['group']
    assert styles[3]['spaceBefore'] > 0 and styles[3]['indent'] is True
    assert [(e['label'], e['section'], e['level']) for e in content['outline']] == [('Chapter One', 0, 1), ('A Subheading', 0, 2)]
    assert client.get(f'/api/versions/{vid}/content').json() == original


def test_epub_image_positions_keep_source_paragraphs_and_only_reference_packaged_images(tmp_path):
    from app.structure import extract_layout
    path = tmp_path / 'illustrations.epub'
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(path, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name.endswith('.opf'):
                data = data.replace(b'</manifest>', b'<item id="pic" href="img/a%20b.jpg" media-type="image/jpeg"/></manifest>')
            if name.endswith('chapter.xhtml'):
                data = b'''<html><body><p>First line</p><div><img src="img/a%20b.jpg"/></div>
                <p>Figure 1</p><img src="https://example.org/a.jpg"><img src="style.css">
                <p>Table:</p><svg><image xlink:href="img/a%20b.jpg"/></svg></body></html>'''
            archive.writestr(name, data)
        archive.writestr('OPS/img/a b.jpg', b'not decoded until displayed')
    text = 'First line\nFigure 1\nTable:'
    hints = extract_layout(path, 'epub', [{'n': 0, 'title': '', 'text': text}])['sections']['0']
    assert [h['paragraph'] for h in hints] == [0, 1, 2]
    assert [h.get('imagesBefore') for h in hints] == [None, ['OPS/img/a b.jpg'], None]
    assert [h.get('imagesAfter') for h in hints] == [None, None, ['OPS/img/a b.jpg']]


def test_epub_nested_fragments_share_block_styles_and_native_toc(client):
    vid = upload(client, epub_bytes(), 'typeset.epub')
    original = client.get(f'/api/versions/{vid}/content').json()['sections']
    assert run_worker(client), 'new EPUB imports should queue a serial layout task'
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert [{k: s[k] for k in ['n', 'title', 'text']} for s in content['sections']] == original
    lines = original[0]['text'].splitlines()
    styles = {s['paragraph']: s for s in content['sections'][0]['structure']}
    first, nested, last = [lines.index(v) for v in ['First', 'nested', 'paragraph.']]
    assert styles[first]['kind'] == 'paragraph' and styles[first]['fontScale'] == 1.25
    assert styles[first]['spaceBefore'] == 2 and styles[first]['spaceAfter'] == .75
    assert styles[first]['indent'] is True
    assert styles[first]['group'] == styles[nested]['group'] == styles[last]['group']
    assert styles[nested]['joinPrevious'] and styles[last]['joinPrevious']
    heading = styles[lines.index('Chapter')]
    assert heading['kind'] == 'heading' and heading['level'] == 1 and heading['fontScale'] == 2
    assert styles[lines.index('Subheading')]['fontScale'] == 1.5
    assert styles[lines.index('A quoted thought.')]['kind'] == 'quote'
    assert styles[lines.index('List item')]['kind'] == 'list'
    assert styles[lines.index('code sample')]['kind'] == 'code'
    assert [(e['label'], e['level'], e['paragraph']) for e in content['outline']] == [('Native chapter label', 1, lines.index('Chapter')), ('Native subtitle', 2, lines.index('Subheading'))]
    assert [entry['href'] for entry in content['outline']] == ['OPS/chapter.xhtml#chapter', 'OPS/chapter.xhtml#sub']


def test_pdf_title_only_page_uses_document_body_font_instead_of_its_own_title(client):
    reader = PdfReader(io.BytesIO(pdf_bytes()))
    writer = PdfWriter()
    page = writer.add_page(reader.pages[0])
    writer.add_page(reader.pages[0])
    title = DecodedStreamObject()
    title.set_data(b'BT /F1 36 Tf 40 740 Td (Book Title) Tj ET')
    page[NameObject('/Contents')] = writer._add_object(title)
    raw = io.BytesIO(); writer.write(raw)
    vid = upload(client, raw.getvalue(), 'title-page.pdf')
    assert run_worker(client)
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    title_style = content['sections'][0]['structure'][0]
    assert title_style['kind'] == 'heading' and title_style['fontScale'] == 2.2
    assert content['sections'][1]['structure'][0]['fontScale'] == 2


def test_pdf_multiline_run_does_not_invent_paragraph_geometry_or_suppress_heuristics(client):
    reader = PdfReader(io.BytesIO(pdf_bytes()))
    writer = PdfWriter(); page = writer.add_page(reader.pages[0])
    stream = DecodedStreamObject()
    # A single text-showing operation has embedded newlines but no separate
    # positions for those fragments; there is no reliable per-line geometry.
    stream.set_data(b'BT /F1 12 Tf 40 700 Td (Chapter 1\nThe first body line is long and\ncontinues onto the next line.) Tj ET')
    page[NameObject('/Contents')] = writer._add_object(stream)
    raw = io.BytesIO(); writer.write(raw)
    vid = upload(client, raw.getvalue(), 'uncertain-geometry.pdf')
    assert run_worker(client)
    styles = client.get(f'/api/versions/{vid}/content?structure=true').json()['sections'][0]['structure']
    assert len(styles) == 3
    assert all('group' not in style and 'kind' not in style for style in styles)
    assert all(style['fontScale'] == 1 for style in styles)


def test_epub_preserves_nested_inline_font_sizes_and_root_relative_units(client):
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(raw, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name == 'OPS/style.css':
                data = b'html { font-size: 20px; } body { font-size: 1rem; } h1 { font-size: 2rem; } p { font-size: 1rem; }'
            if name == 'OPS/chapter.xhtml':
                data = data.replace(b'<span>nested</span>', b'<span style="font-size: 150%">nested</span>')
                data = data.replace(b'font-size: 1.5em', b'font-size: 30px')
            archive.writestr(name, data)
    vid = upload(client, raw.getvalue(), 'inline-fonts.epub')
    assert run_worker(client)
    section = client.get(f'/api/versions/{vid}/content?structure=true').json()['sections'][0]
    lines = section['text'].splitlines()
    styles = {s['paragraph']: s for s in section['structure']}
    assert styles[lines.index('First')]['fontScale'] == 1
    assert styles[lines.index('nested')]['fontScale'] == 1.5
    assert styles[lines.index('Chapter')]['fontScale'] == 2
    assert styles[lines.index('Subheading')]['fontScale'] == 1.5


@pytest.mark.parametrize('navigation', ['missing', 'none', 'both'])
def test_epub_optional_navigation_keeps_styles_and_prefers_epub3_toc(client, navigation):
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(raw, 'w') as archive:
        for name in source.namelist():
            if name == 'OPS/nav.xhtml' and navigation == 'missing':
                continue
            data = source.read(name)
            if name == 'OPS/book.opf' and navigation == 'none':
                data = data.replace(b'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', b'')
            if name == 'OPS/book.opf' and navigation == 'both':
                data = data.replace(b'<item id="nav"', b'<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="nav"')
            archive.writestr(name, data)
        if navigation == 'both':
            archive.writestr('OPS/toc.ncx', '<ncx><navMap><navPoint><navLabel><text>Old duplicate chapter</text></navLabel><content src="chapter.xhtml#chapter"/></navPoint></navMap></ncx>')
    vid = upload(client, raw.getvalue(), f'{navigation}-navigation.epub')
    assert run_worker(client)
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert content['sections'][0]['structure'], 'an optional missing TOC must not discard source typography'
    expected = ['Native chapter label', 'Native subtitle'] if navigation == 'both' else ['Chapter One', 'Subheading']
    assert [entry['label'] for entry in content['outline']] == expected


def test_epub_ordered_list_markers_keep_start_reversed_and_explicit_values(client):
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(raw, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name == 'OPS/chapter.xhtml':
                data = data.replace(b'<ul><li>List item</li></ul>', b'<ol start="3"><li><p>Third item</p></li><li value="7">Seventh item</li><li>Eighth item</li></ol><ol reversed=""><li>Reverse two</li><li>Reverse one</li></ol>')
                data = data.replace(b'<blockquote>A quoted thought.</blockquote>', b'<blockquote><p>A quoted thought.</p></blockquote>')
            archive.writestr(name, data)
    vid = upload(client, raw.getvalue(), 'ordered.epub')
    assert run_worker(client)
    section = client.get(f'/api/versions/{vid}/content?structure=true').json()['sections'][0]
    lines = section['text'].splitlines()
    styles = {s['paragraph']: s for s in section['structure']}
    for label, marker in [('Third item', '3.'), ('Seventh item', '7.'), ('Eighth item', '8.'), ('Reverse two', '2.'), ('Reverse one', '1.')]:
        assert styles[lines.index(label)]['kind'] == 'list'
        assert styles[lines.index(label)]['marker'] == marker
    assert styles[lines.index('A quoted thought.')]['kind'] == 'quote'


def test_old_layout_requests_queue_once_without_reading_or_hashing_source(client, monkeypatch):
    vid = upload(client, pdf_bytes(), 'old.pdf'); store = client.app.state.store
    store.run('DELETE FROM jobs'); store.run('DELETE FROM layouts')
    import app.library as library
    import app.structure as structure
    def forbidden(*args, **kwargs):
        raise AssertionError('indexed content requests must not parse or hash original files')
    monkeypatch.setattr(library, 'sha', forbidden)
    monkeypatch.setattr(structure, 'extract_layout', forbidden)
    for _ in range(3):
        response = client.get(f'/api/versions/{vid}/content?structure=true')
        assert response.status_code == 200 and response.json()['layout_pending'] is True
        assert response.json()['sections'][0]['text'].startswith('Chapter One')
    jobs = store.rows("SELECT * FROM jobs WHERE type='layout'")
    assert len(jobs) == 1
    store.run("UPDATE jobs SET status='failed' WHERE id=?", (jobs[0]['id'],))
    assert client.get(f'/api/versions/{vid}/content?structure=true').json()['layout_pending'] is False
    assert len(store.rows('SELECT * FROM jobs')) == 1
    assert client.post(f"/api/jobs/{jobs[0]['id']}/retry").status_code == 200
    assert client.get(f'/api/versions/{vid}/content?structure=true').json()['layout_pending'] is True
    assert client.post(f"/api/jobs/{jobs[0]['id']}/cancel").status_code == 200
    assert client.get(f'/api/versions/{vid}/content?structure=true').json()['layout_pending'] is False
    assert len(store.rows('SELECT * FROM jobs')) == 1


def test_layout_worker_rejects_replaced_source_without_changing_cached_text(client):
    vid = upload(client, pdf_bytes(), 'replaced.pdf'); store = client.app.state.store
    original = store.rows('SELECT * FROM pages WHERE version_id=?', (vid,))
    version = store.one('SELECT * FROM versions WHERE id=?', (vid,))
    Path(version['path']).write_bytes(b'replaced bytes')
    assert run_worker(client)
    assert store.one("SELECT * FROM jobs WHERE type='layout'")['status'] == 'failed'
    assert store.rows('SELECT * FROM pages WHERE version_id=?', (vid,)) == original
    assert store.one('SELECT * FROM layouts WHERE version_id=?', (vid,)) is None
    assert client.get(f'/api/versions/{vid}/file').status_code == 409


def test_layout_worker_uses_trusted_ocr_pdf_if_original_is_missing(client):
    vid = upload(client, pdf_bytes(), 'scan.pdf'); store = client.app.state.store
    version = store.one('SELECT * FROM versions WHERE id=?', (vid,))
    derived = store.root / 'derived' / 'trusted.pdf'; derived.write_bytes(pdf_bytes())
    store.run('UPDATE versions SET derived=? WHERE id=?', (str(derived), vid))
    Path(version['path']).unlink()
    assert run_worker(client)
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert content['sections'][0]['structure'][0]['fontScale'] == 2
    assert store.one("SELECT * FROM jobs WHERE type='layout'")['status'] == 'done'


def test_layout_worker_cannot_read_unauthorized_original_or_external_derived(client, tmp_path):
    vid = upload(client, pdf_bytes(), 'authorized.pdf'); store = client.app.state.store
    outside = tmp_path / 'outside.pdf'; outside.write_bytes(pdf_bytes())
    store.run('UPDATE versions SET path=?,derived=? WHERE id=?', (str(outside), str(outside), vid))
    indexed = store.rows('SELECT * FROM pages WHERE version_id=?', (vid,))
    assert run_worker(client)
    assert store.one("SELECT * FROM jobs WHERE type='layout'")['status'] == 'failed'
    assert store.one('SELECT * FROM layouts WHERE version_id=?', (vid,)) is None
    assert store.rows('SELECT * FROM pages WHERE version_id=?', (vid,)) == indexed


def test_concurrent_old_version_opens_create_one_background_job(client):
    from concurrent.futures import ThreadPoolExecutor
    from app.structure import queue_layout
    vid = upload(client, pdf_bytes(), 'concurrent.pdf'); store = client.app.state.store
    store.run('DELETE FROM jobs')
    version = store.one('SELECT * FROM versions WHERE id=?', (vid,))
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert all(pool.map(lambda _: queue_layout(store, version), range(16)))
    assert len(store.rows("SELECT * FROM jobs WHERE type='layout'")) == 1


def test_restored_index_rebuilds_from_original_not_legacy_caches(client, tmp_path):
    from app.main import create_app
    from app.library import import_file
    from app.worker import process_one
    root = tmp_path / 'library'
    root.mkdir(exist_ok=True)
    source = root / 'plain.md'
    source.write_text('# Heading', encoding='utf8')
    import_file(client.app.state.store, source)
    backup = client.get('/api/backup').json()
    assert not {'pages','layouts'} & backup['tables'].keys()
    vid = backup['tables']['versions'][0]['id']
    legacy = {**backup['tables'], 'pages': [{'version_id':vid,'n':0,'title':'old','text':'old'}],
              'layouts':[{'version_id':vid,'source_hash':'old','value':'{}'}]}
    for label, saved in [('new', backup), ('old', {**backup, 'tables':legacy})]:
        app = create_app(tmp_path / label, [root], False)
        with TestClient(app, headers={'X-Requested-With': 'NASReader'}) as restored:
            token = (app.state.store.root / 'setup-token.txt').read_text().strip()
            restored.post('/api/auth/setup', json={'token': token, 'password': 'secure-layout-password'})
            assert restored.post('/api/restore', json=saved).status_code == 200
            assert not app.state.store.one('SELECT * FROM pages')
            assert process_one(app.state.store,[root])
            assert app.state.store.one('SELECT * FROM pages WHERE version_id=?', (vid,))['text'] == '# Heading'
            assert len(app.state.store.rows('SELECT * FROM layouts')) == 1


def test_merge_restore_cannot_attach_newer_ocr_layout_to_retained_index(client):
    vid = upload(client, pdf_bytes(), 'retained-index.pdf'); store = client.app.state.store
    assert run_worker(client)
    before = store.rows('SELECT * FROM pages WHERE version_id=?', (vid,))
    backup = client.get('/api/backup').json()
    # A newer OCR backup has the same original-file hash but different canonical
    # text/paragraph coordinates. Merge intentionally retains the older target.
    with store.db() as db:
        for table in ('pages','layouts'):
            backup['tables'][table] = [dict(row) for row in db.execute('SELECT * FROM ' + table)]
    backup['tables']['pages'][0]['text'] = 'New OCR paragraph\nChapter One'
    newer = {'sections': {'0': [{'paragraph': 0, 'kind': 'heading', 'fontScale': 2.2}]}, 'outline': []}
    backup['tables']['layouts'][0]['value'] = json.dumps(newer)
    store.run('DELETE FROM layouts WHERE version_id=?', (vid,))
    assert client.post('/api/restore', json=backup).status_code == 200
    assert store.rows('SELECT * FROM pages WHERE version_id=?', (vid,)) == before
    assert store.one('SELECT * FROM layouts WHERE version_id=?', (vid,)) is None
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert content['layout_pending'] is True
    assert content['sections'][0]['structure'] == []
    assert run_worker(client)
    assert client.get(f'/api/versions/{vid}/content?structure=true').json()['sections'][0]['structure'][0]['fontScale'] == 2


def test_epub_source_separators_preserve_split_words_and_whitespace_node_gaps(client):
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(raw, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name == 'OPS/chapter.xhtml':
                data = data.replace(b'Chapter <span>One</span>', b'Hyper<span>Text</span>')
                data = data.replace(b'First <span>nested</span> paragraph.', b'inter<strong>national</strong> trade <em>has</em> <b>space</b>')
            if name == 'OPS/book.opf':
                data = data.replace(b'<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', b'')
            archive.writestr(name, data)
    vid = upload(client, raw.getvalue(), 'source-joins.epub')
    original = client.get(f'/api/versions/{vid}/content').json()['sections']
    assert run_worker(client)
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    section = content['sections'][0]
    assert section['text'] == original[0]['text']
    lines = section['text'].splitlines()
    styles = {s['paragraph']: s for s in section['structure']}
    for label, separator in [('Text', ''), ('national', ''), ('trade', ' '), ('has', ' '), ('space', ' ')]:
        assert styles[lines.index(label)]['separator'] == separator
    assert content['outline'][0]['label'] == 'HyperText'


def _selector_bomb_epub(count=2500):
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(raw, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name == 'OPS/style.css':
                data = (','.join(f'.selector{i}' for i in range(count)) + '{font-size:2em}').encode()
            archive.writestr(name, data)
    return raw.getvalue()


def test_epub_css_bounds_selector_operations_not_just_rule_count(tmp_path, monkeypatch):
    from bs4 import BeautifulSoup
    from app.library import extract
    from app.structure import extract_layout
    path = tmp_path / 'selectors.epub'; path.write_bytes(_selector_bomb_epub())
    _, sections = extract(path, 'epub')
    original = BeautifulSoup.select
    selectors = []
    def select(soup, selector, *args, **kwargs):
        selectors.append(selector)
        return original(soup, selector, *args, **kwargs)
    monkeypatch.setattr(BeautifulSoup, 'select', select)
    result = extract_layout(path, 'epub', sections)
    assert result['sections']['0']
    assert 0 < len(selectors) <= 256


def test_epub_css_cancellation_is_observed_after_first_selector(tmp_path, monkeypatch):
    from bs4 import BeautifulSoup
    from app.library import extract
    from app.structure import extract_layout
    path = tmp_path / 'cancel-selectors.epub'; path.write_bytes(_selector_bomb_epub())
    _, sections = extract(path, 'epub')
    original = BeautifulSoup.select
    selectors = []
    def select(soup, selector, *args, **kwargs):
        selectors.append(selector)
        return original(soup, selector, *args, **kwargs)
    monkeypatch.setattr(BeautifulSoup, 'select', select)
    with pytest.raises(InterruptedError):
        extract_layout(path, 'epub', sections, cancelled=lambda: bool(selectors))
    assert len(selectors) == 1


def test_epub_css_deduplicates_before_reading_and_caps_total_stylesheet_bytes(monkeypatch):
    from bs4 import BeautifulSoup
    from app.structure import _css_styles
    raw = io.BytesIO()
    payload = b'/*' + b'x' * (1024 * 1024 - 4) + b'*/'
    with zipfile.ZipFile(raw, 'w') as archive:
        for name in ['a.css', 'b.css', 'c.css']:
            archive.writestr('OPS/' + name, payload)
    soup = BeautifulSoup('<html><head>' + ''.join(f'<link rel="stylesheet" href="{name}"/>' for name in ['a.css', 'a.css#duplicate', 'b.css', 'c.css']) + '</head><body><p>Text</p></body></html>', 'html.parser')
    original = zipfile.ZipFile.read
    reads = []
    def read(archive, name, *args, **kwargs):
        reads.append((name, archive.getinfo(name).file_size))
        return original(archive, name, *args, **kwargs)
    monkeypatch.setattr(zipfile.ZipFile, 'read', read)
    with zipfile.ZipFile(raw) as archive:
        _css_styles(soup, archive, 'OPS/chapter.xhtml')
    assert [name for name, _ in reads].count('OPS/a.css') == 1
    assert sum(size for _, size in reads) <= 2 * 1024 * 1024


def test_epub_record_loop_cancellation_prevents_finishing_large_chapter(tmp_path, monkeypatch):
    from app.library import extract
    import app.structure as structure
    path = tmp_path / 'record-cancel.epub'; path.write_bytes(epub_bytes())
    _, sections = extract(path, 'epub')
    original = structure._length
    calls = []
    def length(*args, **kwargs):
        calls.append(True)
        return original(*args, **kwargs)
    monkeypatch.setattr(structure, '_length', length)
    with pytest.raises(InterruptedError):
        structure.extract_layout(path, 'epub', sections, cancelled=lambda: len(calls) >= 5)
    assert len(calls) <= 10


def test_layout_worker_inner_cancel_checks_do_not_open_database_for_each_selector(client, monkeypatch):
    from contextlib import contextmanager
    vid = upload(client, _selector_bomb_epub(), 'worker-selector-budget.epub')
    store = client.app.state.store
    original = store.db
    connections = []
    @contextmanager
    def counted_db():
        connections.append(True)
        with original() as db:
            yield db
    monkeypatch.setattr(store, 'db', counted_db)
    assert run_worker(client)
    assert store.one("SELECT status FROM jobs WHERE version_id=?", (vid,))['status'] == 'done'
    assert len(connections) < 40

def test_epub_keeps_alignment_relative_indent_weight_emphasis_and_hard_breaks(tmp_path):
    from app.structure import extract_layout
    fixture = tmp_path / 'aligned.epub'
    with zipfile.ZipFile(io.BytesIO(epub_bytes())) as source, zipfile.ZipFile(fixture, 'w') as archive:
        for name in source.namelist():
            data = source.read(name)
            if name == 'OPS/chapter.xhtml':
                data = b'<html><head><link rel="stylesheet" href="style.css"/></head><body><h1 align="center">Centred</h1><p class="verse">First <em>phrase</em><br/><strong>Second line</strong></p></body></html>'
            if name == 'OPS/style.css':
                data = b'body { font-size: 16px; line-height: 1.5; } .verse { text-align: justify; text-indent: 1.25em; line-height: 1.8; margin: 1em 2em 3em 1em; }'
            archive.writestr(name, data)
    text = 'Centred\nFirst\nphrase\nSecond line'
    styles = {s['paragraph']: s for s in extract_layout(fixture,'epub',[{'n':0,'text':text}])['sections']['0']}
    assert styles[0]['align'] == 'center'
    assert styles[1]['align'] == 'justify' and styles[1]['firstIndent'] == 1.25
    assert styles[1]['lineScale'] == 1.2 and styles[1]['insetStart'] == 1 and styles[1]['insetEnd'] == 2
    assert styles[2]['italic'] is True
    assert styles[3]['weight'] == 700 and styles[3]['separator'] == '\n'
    assert styles[3]['group'] == styles[1]['group']


def test_previous_layout_is_readable_while_new_hints_are_prepared(client):
    vid = upload(client, epub_bytes(), 'cached.epub')
    assert run_worker(client)
    store = client.app.state.store
    source = store.one('SELECT hash FROM versions WHERE id=?',(vid,))['hash']
    store.run('UPDATE layouts SET source_hash=? WHERE version_id=?',(source,vid))
    content = client.get(f'/api/versions/{vid}/content?structure=true').json()
    assert content['layout_pending'] is True
    assert content['sections'][0]['structure']
    assert run_worker(client)
    assert client.get(f'/api/versions/{vid}/content?structure=true').json()['layout_pending'] is False


def test_pdf_distinct_columns_share_one_immutable_source_line(client):
    reader = PdfReader(io.BytesIO(pdf_bytes()))
    writer = PdfWriter()
    page = writer.add_page(reader.pages[0])
    data = b''.join(
        f'BT /F1 12 Tf {x} {y} Td ({text}) Tj ET\n'.encode()
        for y in (700, 680, 660)
        for x, text in [(40, 'Left paragraph of the book,'), (320, 'Right paragraph on the page.')]
    )
    stream = DecodedStreamObject()
    stream.set_data(data)
    page[NameObject('/Contents')] = writer._add_object(stream)
    raw = io.BytesIO()
    writer.write(raw)
    vid = upload(client,raw.getvalue(),'columns.pdf')
    original = client.get(f'/api/versions/{vid}/content').json()['sections'][0]['text']
    assert run_worker(client)
    section = client.get(f'/api/versions/{vid}/content?structure=true').json()['sections'][0]
    assert section['text'] == original
    assert len(section['structure']) == 3
    for line, hint in zip(original.splitlines(),section['structure']):
        assert line[hint['pdfSplit']:].startswith('Right')
        assert line[:hint['pdfSplit']].strip() == 'Left paragraph of the book,'


def test_running_headers_with_counters_require_consistent_offsets():
    from app.book_typography import collect_typography
    labels = ['河流地理 11', '河流地理 12', '河流地理 13', '河流地理 27', '河流地理 2025']
    pages = [{'n': n, 'text': label+'\n正文中间\n下一句。'} for n, label in enumerate(labels)]
    layout = {'sections': {str(n): [{'paragraph': 0, 'pdfBox': [.2, .06, .3, .04]}] for n in range(5)}}
    collect_typography(pages, layout, 'pdf')
    assert [row[0].get('runningMargin', False) for row in layout['sections'].values()] == [True, True, True, False, False]


def test_resume_gets_whole_book_statistics_and_reuses_geometry(client, monkeypatch):
    from app import structure
    reader = PdfReader(io.BytesIO(pdf_bytes()))
    writer = PdfWriter()
    for _ in range(4):
        writer.add_page(reader.pages[0])
    raw = io.BytesIO()
    writer.write(raw)
    vid = upload(client, raw.getvalue(), 'whole-book.pdf')
    assert run_worker(client)
    store = client.app.state.store
    source = store.one('SELECT hash FROM versions WHERE id=?', (vid,))['hash']
    hints = [{'paragraph': 0, 'pdfBox': [.2, .04, .2, .02], 'fontScale': .9},
             {'paragraph': 1, 'fontScale': 1.1, 'weight': 700},
             {'paragraph': 2, 'fontScale': 1},
             {'paragraph': 3, 'fontScale': 1}]
    old = {'sections': {str(i): hints for i in range(4)}, 'outline': []}
    with store.db() as db:
        db.execute('UPDATE layouts SET source_hash=?,value=? WHERE version_id=?',
                   (source+':layout-3', json.dumps(old), vid))
        for i in range(4):
            db.execute('UPDATE pages SET text=? WHERE version_id=? AND n=?',
                       (f'河流地理\n湖泊观察{i}\n'+'这是对河流的详细描述。'*6+'\n河流地理', vid, i))
    path = f'/api/versions/{vid}/content?structure=true&start=2&limit=1'
    waiting = client.get(path).json()
    assert waiting['layout_pending'] and waiting['sections'][0]['structure'] == hints
    monkeypatch.setattr(structure, 'extract_layout', lambda *_: pytest.fail('must reuse revision 3'))
    assert run_worker(client)
    page = client.get(path).json()
    assert not page['layout_pending'] and len(page['sections']) == 1
    assert page['typography']['22:1:0']['sections'] == 4
    assert page['typography']['22:1:0']['distinct'] == 3
    assert page['typography'] == client.get(f'/api/versions/{vid}/content?structure=true').json()['typography']
    assert page['sections'][0]['structure'][0]['runningMargin']
    assert 'runningMargin' not in page['sections'][0]['structure'][3]
    assert page['sections'][0]['text'] == waiting['sections'][0]['text']


def test_resume_pdf_keeps_previous_layout_until_geometry_ready(client):
    reader = PdfReader(io.BytesIO(pdf_bytes()))
    writer = PdfWriter()
    for _ in range(2):
        writer.add_page(reader.pages[0])
    raw = io.BytesIO()
    writer.write(raw)
    vid = upload(client,raw.getvalue(),'resume.pdf')
    assert run_worker(client)
    store = client.app.state.store
    version = store.one('SELECT * FROM versions WHERE id=?',(vid,))
    old = {'sections':{'1':[{'paragraph':0,'fontScale':1.4}]},'outline':[]}
    store.run('UPDATE layouts SET source_hash=?, value=? WHERE version_id=?',
              (version['hash']+':layout-2',json.dumps(old),vid))
    path = f'/api/versions/{vid}/content?structure=true&start=1&limit=1'
    waiting = client.get(path).json()
    assert waiting['layout_pending'] and waiting['sections'][0]['structure']==old['sections']['1']
    assert run_worker(client)
    updated = client.get(path).json()
    assert not updated['layout_pending']
    assert 'pdfBox' in updated['sections'][0]['structure'][0]
    assert waiting['sections'][0]['text']==updated['sections'][0]['text']
