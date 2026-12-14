"""Reading representations only. Never return the PDF catalog or EPUB archive."""
import base64
import io
import threading
import zipfile
from xml.etree import ElementTree as ET

from fastapi import APIRouter, HTTPException
from pypdf import PdfReader, PdfWriter

from .covers import _member, _member_name, _tags, XML_LIMIT
from .library import VersionFileError, version_file

# Bound peak memory when several readers open illustrated books on a NAS.
_slots = threading.BoundedSemaphore(2)
MAX_RESOURCE = 32 * 1024 * 1024
CONTAINER = 'META-INF/container.xml'
ENCRYPTION = 'META-INF/encryption.xml'


def _payload(raw):
    return {'data': base64.b64encode(raw).decode('ascii')}


def _pdf_leaf(path, page):
    # Rebuild the requested leaf, retaining vector graphics and selectable
    # text, not outlines, attached files, annotations or document metadata.
    with path.open('rb') as stream, PdfReader(stream) as pdf, PdfWriter() as writer:
        if pdf.is_encrypted and not pdf.decrypt(''):
            raise HTTPException(422, 'PDF 已加密')
        if page > len(pdf.pages):
            raise HTTPException(404, '页码超出范围')
        writer.add_page(pdf.pages[page-1], excluded_keys=[
            '/Annots', '/AA', '/Metadata', '/PieceInfo', '/PresSteps', '/B', '/AF',
        ])
        body = io.BytesIO()
        writer.write(body)
        return _payload(body.getvalue())


def _epub_index(archive):
    container = ET.fromstring(_member(archive, CONTAINER, XML_LIMIT))
    opf = next(node.get('full-path') for node in _tags(container, 'rootfile')
               if node.get('media-type') == 'application/oebps-package+xml')
    package = _member_name('', opf)
    metadata = ET.fromstring(_member(archive, package, XML_LIMIT))
    allowed = {CONTAINER, package}
    if ENCRYPTION in archive.NameToInfo:
        allowed.add(ENCRYPTION)
    for node in _tags(metadata, 'item'):
        mime = node.get('media-type', '').lower()
        if not (mime.startswith(('image/', 'font/', 'application/font-')) or mime in {
            'application/xhtml+xml', 'application/x-dtbncx+xml', 'text/html', 'text/css',
            'application/vnd.ms-opentype', 'application/x-font-ttf', 'application/x-font-opentype',
            'application/x-font-woff', 'application/smil+xml',
        }):
            continue
        try:
            name = _member_name(package, node.get('href', ''))
        except ValueError:
            continue
        if name in archive.NameToInfo:
            allowed.add(name)
    return {name: archive.getinfo(name).file_size for name in allowed}


def routes(store, roots):
    router = APIRouter()

    @router.get('/api/versions/{vid}/reader/{part}')
    def read_part(vid: str, part: str, page: int = 1, member: str = ''):
        version = store.one('SELECT * FROM versions WHERE id=?', (vid,))
        if not version or not ((part == 'page' and version['format'] == 'pdf') or
                               (part in ('spine', 'resource') and version['format'] == 'epub')):
            raise HTTPException(404, '阅读内容不存在')
        if part == 'page' and not 1 <= page <= version['pages']:
            raise HTTPException(404, '页码超出范围')
        try:
            path = version_file(store, version, roots)
            with _slots:
                if part == 'page':
                    return _pdf_leaf(path, page)
                with zipfile.ZipFile(path) as archive:
                    sizes = _epub_index(archive)
                    if part == 'spine':
                        return {'sizes': sizes}
                    if member not in sizes:
                        raise HTTPException(404, '书内资源不存在')
                    return _payload(_member(archive, member, MAX_RESOURCE))
        except VersionFileError as exc:
            raise HTTPException(exc.status, exc.detail) from exc
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(422, '无法载入此页或章节，请尝试文字重排') from exc

    return router
