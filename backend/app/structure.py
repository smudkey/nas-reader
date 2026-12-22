"""Optional source styles aligned to immutable, already indexed text fragments.

This module never changes pages.text. Unsupported source layout is deliberately
left without hints so the reader can apply its conservative text heuristics.
"""
import json
import math
import posixpath
import re
import unicodedata
import zipfile
from bisect import bisect_right
from collections import defaultdict
from urllib.parse import unquote
from xml.etree import ElementTree as ET

from bs4 import BeautifulSoup, CData, NavigableString
from pypdf import PdfReader

from .storage import now, uid

LAYOUT_REVISION = 2
PDF_LAYOUT_REVISION = 5
EPUB_LAYOUT_REVISION = 4


def layout_source_key(version):
    revision = {'pdf': PDF_LAYOUT_REVISION, 'epub': EPUB_LAYOUT_REVISION}.get(version['format'], LAYOUT_REVISION)
    return f"{version['hash']}:layout-{revision}"


def queue_layout(store, version, *, refresh=False, parent_id=None):
    """One automatic attempt per version; failed/cancelled jobs need retry.

    BEGIN IMMEDIATE also serializes concurrent reader opens and import jobs.
    No original file is opened, read, parsed, or hashed on this path.
    """
    vid = version['id']
    with store.db() as db:
        db.execute('BEGIN IMMEDIATE')
        if refresh:
            db.execute('DELETE FROM layouts WHERE version_id=?', (vid,))
        cached = db.execute('SELECT source_hash FROM layouts WHERE version_id=?', (vid,)).fetchone()
        if cached and (cached['source_hash'] == layout_source_key(version) or parent_id and cached['source_hash'] == version['hash']):
            return False
        if version['format'] not in ('pdf', 'epub'):
            db.execute('INSERT OR REPLACE INTO layouts VALUES(?,?,?)', (vid, layout_source_key(version), '{"sections":{},"outline":[]}'))
            return False
        previous = db.execute("SELECT id,status FROM jobs WHERE type='layout' AND version_id=? ORDER BY created DESC LIMIT 1", (vid,)).fetchone()
        if previous:
            if previous['status'] in ('queued', 'running'):
                return True
            if not refresh and previous['status'] in ('failed', 'cancelled'):
                return False
            # A completed job with a missing cache can follow an older backup
            # merge or an intentional invalidation; regenerate its metadata.
        count = db.execute('SELECT count(*) FROM pages WHERE version_id=?', (vid,)).fetchone()[0]
        parent = db.execute("SELECT cancel,status FROM jobs WHERE id=? AND type='scan'", (parent_id,)).fetchone() if parent_id else None
        cancelled = bool(parent and (parent['cancel'] or parent['status'] == 'cancelled'))
        db.execute('INSERT INTO jobs(id,type,version_id,total,created,updated,parent_id,status,cancel) VALUES(?,?,?,?,?,?,?,?,?)', (uid(), 'layout', vid, count, now(), now(), parent_id, 'cancelled' if cancelled else 'queued', int(cancelled)))
        return not cancelled


def _compact(value):
    return re.sub(r'\s+', '', value)


def _paragraphs(text):
    # Matches JavaScript text.split(/\n+/).filter(Boolean), including its indexes.
    return [part for part in re.split(r'\n+', text) if part]


def _aligned(text, records, cancelled=None):
    """Map exact normalized character spans, retaining all original indexes."""
    stream = ''
    ends = []
    nonempty = []
    for record in records:
        _check_cancel(cancelled)
        value = _compact(record['text'])
        if not value:
            continue
        stream += value
        ends.append(len(stream))
        nonempty.append(record)
    cursor = 0
    for paragraph, value in enumerate(_paragraphs(text)):
        _check_cancel(cancelled)
        value = _compact(value)
        if not value:
            continue
        start = stream.find(value, cursor)
        # A mismatch is not permission to guess annotation coordinates.
        if start < 0:
            continue
        finish = start + len(value)
        left, right = bisect_right(ends, start), bisect_right(ends, finish - 1)
        yield paragraph, nonempty[left:right + 1]
        cursor = finish


def _bounded(value, lower, upper):
    return round(max(lower, min(upper, value)), 3)


def _check_cancel(cancelled):
    if cancelled and cancelled():
        raise InterruptedError('排版提取已取消')


def extract_layout(path, fmt, sections, cancelled=None, progress=None):
    if fmt == 'pdf':
        return _pdf_layout(path, sections, cancelled, progress)
    if fmt == 'epub':
        return _epub_layout(path, sections, cancelled, progress)
    return {'sections': {}, 'outline': []}


def _pdf_advance(text, size):
    return size * sum(.3 if char.isspace() else
                      1 if unicodedata.east_asian_width(char) in ('W', 'F') else .52
                      for char in text.strip())


def _pdf_line_hint(text, runs, bounds):
    # Both the NAS and phone record normalized line geometry. Never split the
    # stored string: search and old notes still address its UTF-16 offsets.
    if not bounds or len(runs) not in (1, 2) or not all(r['geometry'] for r in runs):
        return {}
    left, top, width, height = bounds
    a = runs[0]
    x, y = (a['x'] - left) / width, (top - a['y']) / height
    if not (0 <= x < 1 and 0 <= y <= 1):
        return {}
    if len(runs) == 1:
        return {'pdfBox': [round(v, 5) for v in (x, y, _pdf_advance(text, a['size']) / width, a['size'] / height)]}
    b = runs[1]
    right = (b['x'] - left) / width
    if not (x < .32 and .46 < right < .73 and right - x > .31
            and abs(a['y'] - b['y']) <= a['size'] * .45
            and abs(b['size'] / a['size'] - 1) < .1
            and a['x'] + _pdf_advance(a['text'], a['size']) + a['size'] < b['x']):
        return {}
    first, second = a['text'].strip(), b['text'].strip()
    if not first or not second or not text.lstrip().startswith(first) or not text.rstrip().endswith(second):
        return {}
    cut = len(text.rstrip()) - len(second)
    if text[:cut].strip() != first:
        return {}
    return {'pdfSplit': len(text[:cut].encode('utf-16-le')) // 2}


_SCAN_LABEL = re.compile(r'^(?:请|請)?(?:扫[描]?码|掃[描]?碼|扫描二维码|掃描二維碼)(?:看|观看|觀看|阅读|閱讀|获取|獲取|下载|下載|收听|收聽|学习|學習|播放|查看|访问|訪問|听|聽).{1,14}$')


def _white_leaf(page):
    """Prove no visible paint. Unknown operators, forms and annotations are not blank."""
    if page.get('/Annots'):
        return False
    content = page.get_contents()
    if content is None:
        return True
    white, stack = False, []
    for args, op in content.operations:
        if op == b'q':
            stack.append(white)
        elif op == b'Q':
            if not stack:
                return False
            white = stack.pop()
        elif op in (b'rg', b'g'):
            white = len(args) == (3 if op == b'rg' else 1) and all(v == 1 for v in args)
        elif op in (b'f', b'f*', b'F'):
            if not white:
                return False
        elif op not in (b'cm', b're', b'W', b'W*', b'n', b'RG', b'G', b'gs'):
            return False
    return not stack


def _pdf_page_images(page, visitor=None):
    box = page.cropbox
    width, height = float(box.width), float(box.height)
    images = (page.get('/Resources') or {})
    if hasattr(images, 'get_object'):
        images = images.get_object()
    images = images.get('/XObject', {}) if isinstance(images, dict) else {}
    if hasattr(images, 'get_object'):
        images = images.get_object()
    rects = []

    def image(op, args, cm, tm):
        if page.rotation or width <= 0 or height <= 0 or op != b'Do' or not args or len(rects) >= 32:
            return
        try:
            if images[args[0]].get_object().get('/Subtype') != '/Image':
                return
            a, b, c, d, x, y = map(float, cm)
            left, top = (x - float(box.left))/width, (float(box.top) - y - d)/height
            w, h = a/width, d/height
            if (abs(b)+abs(c) < .01 and 0 <= left < 1 and 0 <= top < 1
                    and .055 <= w <= 1-left+.001 and .055 <= h <= 1-top+.001):
                rects.append((y, (left, top, w, h)))
        except (TypeError, KeyError, ValueError, AttributeError, IndexError):
            return

    page.extract_text(visitor_text=visitor, visitor_operand_before=image)
    return rects


def supplement_pdf_visuals(source, sections, layout, cancelled=None, reader=None, by_page=None):
    """Only revisit pages without text or with a printed scan label, including old caches."""
    def images_at(index):
        if by_page and index in by_page:
            return by_page[index][2]
        return _pdf_page_images(reader.pages[index])

    for section in sections:
        _check_cancel(cancelled)
        text, n = section['text'], section['n']
        empty = not text.strip()
        if not empty and '扫' not in text and '掃' not in text:
            continue
        labels = [i for i, line in enumerate(_paragraphs(text)) if _SCAN_LABEL.fullmatch(_compact(line))]
        if not empty and not labels:
            continue
        if reader is None:
            reader = PdfReader(source)
            if reader.is_encrypted and not reader.decrypt(''):
                return
        if n >= len(reader.pages):
            continue
        page = reader.pages[n]
        styles = layout['sections'].setdefault(str(n), [])
        if empty and _white_leaf(page):
            layout['sections'][str(n)] = [{'paragraph': 0, 'pdfLeaf': 'blank'}]
            continue
        box = page.cropbox
        width, height = float(box.width), float(box.height)
        if page.rotation or width <= 0 or height <= 0:
            continue
        rects = [rect for _, rect in images_at(n)]
        if empty and len(rects) == 1 and rects[0][2]*rects[0][3] >= .25:
            # Keep the entire leaf, including possible vector labels. This
            # is presentation metadata, not a decision to disable OCR.
            layout['sections'][str(n)] = [{'paragraph': 0, 'pdfLeaf': 'visual'}]
        for style in styles:
            if style['paragraph'] not in labels or not style.get('pdfBox') or style.get('figure'):
                continue
            x, y, w, _ = style['pdfBox']
            candidates = [(l,t,a,b) for l,t,a,b in rects
                          if .8 <= a*width/(b*height) <= 1.25 and a <= .35
                          and -.01 <= y-t-b <= .085 and abs(x+w/2-l-a/2) < .08]
            previous = False
            if not candidates and n > 0 and y < .15:
                # A caption alone at the top may belong to a small code at
                # the foot of the preceding leaf. Require matching geometry.
                prior = reader.pages[n-1]
                if not prior.rotation and prior.cropbox == box:
                    candidates = [(l,t,a,b) for _, (l,t,a,b) in images_at(n-1)
                                  if .8 <= a*width/(b*height) <= 1.25 and a <= .35
                                  and t+b >= .85 and abs(x+w/2-l-a/2) < .06]
                    previous = True
            if len(candidates) == 1:
                if previous:
                    style['figurePrevious'] = True
                style['figure'] = [round(v,5) for v in candidates[0]]


def _pdf_layout(path, sections, cancelled, progress):
    reader = PdfReader(path)
    if reader.is_encrypted and not reader.decrypt(''):
        raise ValueError('PDF 已加密，无法提取排版')
    result = {'sections': {}, 'outline': []}
    indexed = {section['n']: section for section in sections}
    by_page = {}
    weights = defaultdict(int)
    for n, page in enumerate(reader.pages):
        _check_cancel(cancelled)
        if n not in indexed:
            continue
        records = []
        center_x = float(page.mediabox.left) + float(page.mediabox.width) / 2

        def visitor(text, cm, tm, font, size):
            if not text.strip() or not math.isfinite(size) or size <= 0:
                return
            scale = math.hypot(cm[0], cm[1]) or 1
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            if not all(math.isfinite(v) for v in (x, y, scale)):
                return
            records.append({'text': text, 'size': size * scale, 'x': x, 'y': y,
                            'geometry': len([line for line in text.splitlines() if line.strip()]) == 1,
                            'font': str(font.get('/BaseFont','')) if font else ''})

        box = page.cropbox
        width, height = float(box.width), float(box.height)
        figures = _pdf_page_images(page, visitor)
        bounds = None if page.rotation or width <= 0 or height <= 0 else (float(box.left), float(box.top), width, height)
        by_page[n] = (records, center_x, figures, bounds)
        for record in records:
            weights[round(record['size'], 2)] += len(_compact(record['text']))
        if progress:
            progress(n + 1)
    # One character-weighted median for the document retains large typography
    # on chapter/title-only pages, which cannot supply their own body baseline.
    cumulative = 0
    body = 12
    midpoint = sum(weights.values()) / 2
    for size, count in sorted(weights.items()):
        cumulative += count
        if cumulative >= midpoint:
            body = size
            break
    larger = sorted([size for size in weights if size / body >= 1.15], reverse=True)
    for n, (records, center_x, figures, bounds) in by_page.items():
        _check_cancel(cancelled)
        baseline = min((record['x'] for record in records if abs(record['size'] / body - 1) < .1), default=0)
        styles = []
        previous = None
        coordinates = []
        paragraphs = _paragraphs(indexed[n]['text'])
        for paragraph, runs in _aligned(indexed[n]['text'], records):
            record = max(runs, key=lambda run: len(_compact(run['text'])))
            font_scale = _bounded(record['size'] / body, .8, 2.2)
            text = paragraphs[paragraph]
            heading = font_scale >= 1.15 and len(text.strip()) <= 200
            style = {'paragraph': paragraph, 'fontScale': font_scale}
            style.update(_pdf_line_hint(text, runs, bounds))
            if re.search(r'bold|semibold|black|demi|heavy', record['font'], re.I):
                style['weight'] = 700
            if re.search(r'italic|oblique', record['font'], re.I):
                style['italic'] = True
            if heading:
                style['kind'] = 'heading'
                style['level'] = min(6, 1 + next((i for i, size in enumerate(larger) if abs(size - record['size']) < .1), 0))
            geometry = len(runs) == 1 and record['geometry']
            if geometry:
                style['group'] = f'p{n}:{paragraph}'
                # Only infer centering on short display lines with a strong geometric signal.
                advance = _pdf_advance(text, record['size'])
                if (heading and len(text.strip()) <= 80 and record['x'] - baseline > 2 * body
                        and abs(record['x'] + advance / 2 - center_x) < body * 1.35):
                    style['align'] = 'center'
                if not heading and .8 * body < record['x'] - baseline < 6 * body:
                    style['indent'] = True
                    style['firstIndent'] = _bounded((record['x'] - baseline) / record['size'], .5, 4)
                if previous and previous['geometry']:
                    gap = previous['record']['y'] - record['y']
                    if gap > body * 1.7:
                        style['spaceBefore'] = _bounded(gap / body - 1.35, 0, 1.3)
                        if gap > body * 2.2:
                            style['joinPrevious'] = False
                    prev_text = previous['text'].rstrip()
                    if (not heading and previous['style'].get('kind') != 'heading'
                            and .7 * body <= gap <= 1.7 * body
                            and abs(previous['record']['x'] - record['x']) <= .75 * body
                            and abs(previous['style']['fontScale'] - font_scale) < .1
                            and not re.search(r'[.!?。！？:：;；]$|^\s*(?:[•●▪]|\d+[.)、])', prev_text)
                            and not re.match(r'\s*(?:[•●▪]|\d+[.)、])', text)):
                        style['joinPrevious'] = True
                        style['group'] = previous['style']['group']
            styles.append(style)
            coordinates.append((record['y'],style))
            previous = {'style': style, 'record': record, 'text': text, 'geometry': geometry}
        for y, rect in figures:
            if rect[2] < .24 or rect[3] < .08 or rect[2]*rect[3] >= .72:
                continue
            if not coordinates:
                break
            # The caption normally sits immediately below the image.
            below = [item for item in coordinates if item[0] <= y + body*.5]
            _,style = min(below or coordinates, key=lambda item: abs(item[0]-y))
            style.setdefault('figure', [round(v,5) for v in rect])
        result['sections'][str(n)] = styles

    supplement_pdf_visuals(path, sections, result, cancelled, reader, by_page)

    def bookmarks(items, level=1):
        for item in items:
            if isinstance(item, list):
                bookmarks(item, min(6, level + 1))
                continue
            try:
                section = reader.get_destination_page_number(item)
                label = str(item.title).strip()
                if section in indexed and label:
                    entry = {'label': label, 'section': section, 'level': level}
                    lines = _paragraphs(indexed[section]['text'])
                    match = next((i for i, line in enumerate(lines) if _compact(line) == _compact(label)), None)
                    if match is not None:
                        entry['paragraph'] = match
                    result['outline'].append(entry)
            except (AttributeError, KeyError, TypeError, ValueError):
                continue
    try:
        bookmarks(reader.outline)
    except (AttributeError, KeyError, TypeError, ValueError):
        pass
    return result


_BLOCKS = {'p', 'li', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'}
_HEADING_SIZES = {'h1': 2, 'h2': 1.5, 'h3': 1.17, 'h4': 1, 'h5': .83, 'h6': .67}


def _declarations(source):
    declarations = {}
    for part in source.split(';'):
        if ':' in part:
            name, value = part.split(':', 1)
            declarations[name.strip().lower()] = value.strip().lower().replace('!important', '').strip()
    if 'margin' in declarations:
        values = declarations['margin'].split()
        if 1 <= len(values) <= 4:
            declarations.setdefault('margin-top', values[0])
            declarations.setdefault('margin-bottom', values[2] if len(values) > 2 else values[0])
            declarations.setdefault('margin-right', values[1] if len(values) > 1 else values[0])
            declarations.setdefault('margin-left', values[3] if len(values) > 3 else values[1] if len(values) > 1 else values[0])
    return declarations


def _length(value, parent_size, root_size=16, default=None):
    if not value:
        return default
    match = re.fullmatch(r'(-?(?:\d+(?:\.\d*)?|\.\d+))(px|pt|em|rem|%)?', value.strip())
    if not match:
        return default
    number, unit = float(match[1]), match[2] or 'px'
    factor = {'px': 1, 'pt': 4 / 3, 'em': parent_size, 'rem': root_size, '%': parent_size / 100}[unit]
    return number * factor


_CSS_MAX_BYTES = 2 * 1024 * 1024
_CSS_MAX_SOURCES = 32
_CSS_MAX_SELECTORS = 256


def _css_styles(soup, archive, name, cancelled=None):
    sources = []
    total_bytes = 0
    for tag in soup.find_all('style'):
        _check_cancel(cancelled)
        if len(sources) >= _CSS_MAX_SOURCES:
            break
        source = tag.get_text()
        size = len(source.encode('utf-8'))
        if size <= _CSS_MAX_BYTES - total_bytes:
            sources.append(source)
            total_bytes += size
    seen = set()
    for link in soup.find_all('link', href=True):
        _check_cancel(cancelled)
        if len(sources) >= _CSS_MAX_SOURCES or total_bytes >= _CSS_MAX_BYTES:
            break
        if 'stylesheet' not in link.get('rel', []):
            continue
        target = posixpath.normpath(posixpath.join(posixpath.dirname(name), unquote(link['href'].split('#')[0])))
        if target in seen:
            continue
        seen.add(target)
        try:
            info = archive.getinfo(target)
            if info.file_size <= _CSS_MAX_BYTES - total_bytes:
                sources.append(archive.read(target).decode('utf-8', errors='replace'))
                total_bytes += info.file_size
        except KeyError:
            continue
    matched = defaultdict(dict)
    priorities = defaultdict(dict)
    count = 0
    for source in sources:
        _check_cancel(cancelled)
        source = re.sub(r'/\*.*?\*/', '', source, flags=re.S)
        for rule in re.finditer(r'([^{}]+)\{([^{}]*)\}', source):
            _check_cancel(cancelled)
            if count >= _CSS_MAX_SELECTORS:
                break
            selector_group, body = rule.groups()
            declarations = _declarations(body)
            for selector in selector_group.split(','):
                _check_cancel(cancelled)
                if count >= _CSS_MAX_SELECTORS:
                    break
                count += 1
                selector = selector.strip()
                # Deliberately support only basic local selectors; no arbitrary
                # CSS queries, remote imports, scripts, or network requests.
                if not selector or len(selector) > 256 or not re.fullmatch(r'[\w.#*>\s-]+', selector):
                    continue
                specificity = selector.count('#') * 100 + selector.count('.') * 10 + len(re.findall(r'(?:^|[\s>])\w+', selector))
                try:
                    elements = soup.select(selector)
                except Exception:
                    continue
                _check_cancel(cancelled)
                for element in elements:
                    _check_cancel(cancelled)
                    key = id(element)
                    for prop, value in declarations.items():
                        if specificity >= priorities[key].get(prop, -1):
                            matched[key][prop] = value
                            priorities[key][prop] = specificity
    for element in soup.find_all(True):
        _check_cancel(cancelled)
        matched[id(element)].update(_declarations(element.get('style', '')))
    return matched


def _ordered_markers(soup):
    markers = {}

    def integer(value, default):
        try:
            return int(str(value)) if len(str(value)) <= 9 else default
        except (TypeError, ValueError):
            return default

    for ordered in soup.find_all('ol'):
        items = ordered.find_all('li', recursive=False)
        reverse = ordered.has_attr('reversed')
        number = integer(ordered.get('start'), len(items) if reverse else 1)
        for item in items:
            number = integer(item.get('value'), number)
            markers[id(item)] = f'{number}.'
            number += -1 if reverse else 1
    return markers


def _epub_layout(path, sections, cancelled, progress):
    import io
    from PIL import Image
    from .covers import CoverError, _member_name
    result = {'sections': {}, 'outline': []}
    indexed = {section['n']: section for section in sections}
    targets = {}
    section_paths = {}
    fallback = []
    with zipfile.ZipFile(path) as archive:
        if sum(info.file_size for info in archive.infolist()) > 400 * 1024 * 1024:
            raise ValueError('EPUB 解压体积超过限制')
        container = ET.fromstring(archive.read('META-INF/container.xml'))
        opf = next(element.attrib['full-path'] for element in container.iter() if element.tag.endswith('rootfile'))
        root = ET.fromstring(archive.read(opf))
        base = posixpath.dirname(opf)
        manifest = {element.attrib['id']: element.attrib for element in root.iter() if element.tag.endswith('}item')}
        images = set()
        for item in manifest.values():
            if item.get('media-type', '').lower().startswith('image/'):
                try:
                    image = _member_name(opf, item.get('href', ''))
                except (ValueError, CoverError):
                    continue
                if image in archive.NameToInfo and archive.getinfo(image).file_size <= 32 * 1024 * 1024:
                    images.add(image)
        # A small header is enough for common illustrations. Cap both the
        # number of seeks and bytes, and never decode pixels while indexing.
        shapes = {}

        def image_hint(member):
            if member in shapes:
                return shapes[member]
            if len(shapes) >= 512:
                return member
            shapes[member] = member
            try:
                with archive.open(member) as stream:
                    header = stream.read(8192)
                with Image.open(io.BytesIO(header), formats=('JPEG', 'PNG', 'GIF', 'WEBP')) as image:
                    if image.width > 0 and image.height > 0:
                        shapes[member] = {'path': member, 'ratio': round(image.width / image.height, 4)}
            except (OSError, ValueError, Image.DecompressionBombError, zipfile.BadZipFile):
                pass  # Unknown dimensions still get a bounded, zoomable slot.
            return shapes[member]
        spine = [element for element in root.iter() if element.tag.endswith('}itemref')]
        for n, itemref in enumerate(spine):
            _check_cancel(cancelled)
            if n not in indexed:
                continue
            href = manifest.get(itemref.attrib['idref'], {}).get('href', '')
            name = posixpath.normpath(posixpath.join(base, unquote(href)))
            section_paths[name] = n
            soup = BeautifulSoup(archive.read(name), 'html.parser')
            styles = _css_styles(soup, archive, name, cancelled)
            markers = _ordered_markers(soup)
            computed = {}

            def font_size(element):
                if element is None or getattr(element, 'name', None) == '[document]':
                    return 16
                key = id(element)
                if key not in computed:
                    parent_size = font_size(element.parent)
                    root_size = font_size(soup.html) if soup.html is not None and element is not soup.html else 16
                    default = parent_size * _HEADING_SIZES.get(element.name, 1)
                    computed[key] = max(1, _length(styles.get(key, {}).get('font-size'), parent_size, root_size, default=default))
                return computed[key]

            body_size = font_size(soup.body) if soup.body else 16
            root_size = font_size(soup.html) if soup.html else 16

            def inherited(element, key, legacy=None):
                for candidate in [element, *element.parents]:
                    css = styles.get(id(candidate), {})
                    if key in css and css[key] not in ('inherit', 'unset'):
                        return css[key], candidate
                    if legacy and candidate.get(legacy):
                        return str(candidate.get(legacy)).lower(), candidate
                return None, element

            def emphases(parent):
                weight = italic = None
                for candidate in [parent, *parent.parents]:
                    css = styles.get(id(candidate), {})
                    if weight is None:
                        raw = css.get('font-weight')
                        if raw in ('bold','bolder') or not raw and candidate.name in ('b','strong'):
                            weight = 700
                        elif raw in ('normal','lighter'):
                            weight = 400
                        elif raw and re.fullmatch(r'[1-9]00',raw):
                            weight = min(900,max(400,int(raw)))
                    if italic is None:
                        raw = css.get('font-style')
                        if raw in ('italic','oblique') or not raw and candidate.name in ('i','em','cite'):
                            italic = True
                        elif raw == 'normal':
                            italic = False
                    if weight is not None and italic is not None:
                        break
                return weight, italic

            def line_ratio(element):
                value, owner = inherited(element, 'line-height')
                if not value or value == 'normal':
                    return None
                if re.fullmatch(r'(?:\d+(?:\.\d*)?|\.\d+)', value):
                    return float(value)
                length = _length(value, font_size(owner), root_size)
                return length / font_size(owner) if length is not None and length > 0 else None

            body_line = line_ratio(soup.body) if soup.body else None
            for element in soup(['script', 'style', 'iframe', 'object']):
                element.decompose()
            records = []
            illustrations = []
            blocks = {}
            heading_labels = {}
            previous_raw_group = None
            previous_raw_ends_space = False
            whitespace_gap = False
            hard_break = False
            for string in soup.descendants:
                _check_cancel(cancelled)
                if getattr(string, 'name', None) in ('img', 'image'):
                    href = string.get('src') or string.get('href') or string.get('xlink:href')
                    if not href or string.find_parent(['noscript', 'template']) or string.has_attr('hidden'):
                        continue
                    try:
                        image = _member_name(name, href)
                    except (ValueError, CoverError):
                        continue
                    if image in images:
                        illustrations.append((len(records), image_hint(image)))
                    continue
                if getattr(string,'name',None) == 'br':
                    hard_break = True
                    continue
                if type(string) not in (NavigableString, CData):
                    continue
                raw = str(string)
                if not raw.strip():
                    whitespace_gap = whitespace_gap or bool(raw)
                    continue
                parent = string.parent
                block = next((element for element in [parent, *parent.parents] if element.name in _BLOCKS), parent)
                key = id(block)
                group = blocks.setdefault(key, f'e{n}:{len(blocks)}')
                tag = block.name
                kind = 'heading' if tag in _HEADING_SIZES else {'li': 'list', 'blockquote': 'quote', 'pre': 'code', 'code': 'code'}.get(tag, 'paragraph')
                # Inline <code> retains its containing paragraph, while <pre>
                # and stand-alone code blocks remain a source block.
                outer = next((element for element in block.parents if element.name in _BLOCKS), None)
                if tag == 'code' and outer is not None:
                    block = outer; key = id(block); group = blocks.setdefault(key, f'e{n}:{len(blocks)}')
                    kind = 'code' if outer.name == 'pre' else 'paragraph'
                if kind == 'paragraph':
                    context = next((element for element in block.parents if element.name in ('li', 'blockquote', 'pre')), None)
                    if context is not None:
                        kind = {'li': 'list', 'blockquote': 'quote', 'pre': 'code'}[context.name]
                css = styles.get(key, {})
                size = font_size(block)
                hint = {'kind': kind, 'fontScale': _bounded(font_size(parent) / body_size, .8, 2.2), 'group': group}
                if group == previous_raw_group:
                    hint['separator'] = '\n' if hard_break else ' ' if whitespace_gap or previous_raw_ends_space or raw[0].isspace() else ''
                previous_raw_group = group
                previous_raw_ends_space = raw[-1].isspace()
                whitespace_gap = hard_break = False
                align, _ = inherited(block, 'text-align', 'align')
                if align in ('left','right','center','justify','start','end'):
                    hint['align'] = align
                weight, italic = emphases(parent)
                if weight is not None:
                    hint['weight'] = weight
                if italic is not None:
                    hint['italic'] = italic
                line = line_ratio(block)
                if line is not None and (not body_line or abs(line - body_line) > .02):
                    hint['lineScale'] = _bounded(line / (body_line or 1.5), .7, 1.5)
                for prop, legacy, field in [('margin-inline-start','margin-left','insetStart'),('margin-inline-end','margin-right','insetEnd')]:
                    value = css.get(prop,css.get(legacy,''))
                    length = _length(value,size,root_size) if not value.endswith('%') else None
                    if length is not None and length > 0:
                        hint[field] = _bounded(length / size,0,4)
                if kind == 'list':
                    item = block if block.name == 'li' else next((element for element in block.parents if element.name == 'li'), None)
                    if item is not None and id(item) in markers:
                        hint['marker'] = markers[id(item)]
                if kind == 'heading':
                    hint['level'] = int(tag[1])
                    if key not in heading_labels:
                        heading_labels[key] = re.sub(r'\s+', ' ', block.get_text()).strip()
                for prop, output in [('margin-top', 'spaceBefore'), ('margin-bottom', 'spaceAfter')]:
                    length = _length(css.get(prop), size, font_size(soup.html) if soup.html else 16)
                    if length is not None:
                        hint[output] = _bounded(length / size, 0, 3)
                indent, _ = inherited(block, 'text-indent')
                length = _length(indent,size,root_size) if indent and not indent.endswith('%') else None
                if length is not None:
                    hint['indent'] = length > 0
                    hint['firstIndent'] = _bounded(length / size,0,4)
                anchors = [element.get('id') for element in [parent, *parent.parents] if element.get('id')]
                records.append({'text': str(string).strip(), 'hint': hint, 'anchors': anchors, 'label': heading_labels.get(key, ''), 'position': len(records)})
            hints = []
            image_index = 0
            previous_group = None
            previous_record = None
            for paragraph, runs in _aligned(indexed[n]['text'], records, cancelled):
                hint = dict(runs[0]['hint'])
                hint['paragraph'] = paragraph
                # Only store member names. Preserve text and note coordinates,
                # and read actual pixels only when the illustration is visible.
                while image_index < len(illustrations) and illustrations[image_index][0] <= runs[0]['position']:
                    hint.setdefault('imagesBefore', []).append(illustrations[image_index][1])
                    image_index += 1
                if previous_group == hint['group']:
                    hint['joinPrevious'] = True
                    if runs[0] is previous_record and hint['kind'] != 'code':
                        # Multiple indexed fragments inside one raw HTML text
                        # node are separated by an original newline/whitespace.
                        hint['separator'] = ' '
                elif hint['kind'] == 'heading':
                    fallback.append({'label': runs[0]['label'], 'section': n, 'paragraph': paragraph, 'level': hint['level']})
                previous_group = hint['group']
                previous_record = runs[-1]
                hints.append(hint)
                for run in runs:
                    for anchor in run['anchors']:
                        targets.setdefault((name, anchor), paragraph)
            if image_index < len(illustrations):
                if not hints:
                    hints.append({'paragraph': 0})
                hints[-1]['imagesAfter'] = [path for _, path in illustrations[image_index:]]
            result['sections'][str(n)] = hints
            if progress:
                progress(n + 1)

        def outline_entry(label, href, source, level):
            file, _, anchor = unquote(href).partition('#')
            target = posixpath.normpath(posixpath.join(posixpath.dirname(source), file)) if file else source
            if target not in section_paths or not label.strip():
                return
            entry = {'label': label.strip(), 'section': section_paths[target], 'level': min(6, max(1, level)), 'href': target + ('#' + anchor if anchor else '')}
            if (target, anchor) in targets:
                entry['paragraph'] = targets[(target, anchor)]
            result['outline'].append(entry)

        # EPUB2 NCX is often listed before EPUB3 navigation in a manifest.
        # Always resolve the latter first to avoid duplicate native entries.
        for item in sorted(manifest.values(), key=lambda item: 'nav' not in item.get('properties', '').split()):
            source = posixpath.normpath(posixpath.join(base, unquote(item.get('href', ''))))
            if 'nav' in item.get('properties', '').split():
                try:
                    soup = BeautifulSoup(archive.read(source), 'html.parser')
                except KeyError:
                    continue
                nav = next((nav for nav in soup.find_all('nav') if 'toc' in nav.get('epub:type', '').split() or nav.get('role') == 'doc-toc'), None)
                if nav:
                    for anchor in nav.find_all('a', href=True):
                        level = sum(1 for parent in anchor.parents if parent.name in ('ol', 'ul'))
                        outline_entry(anchor.get_text(' ', strip=True), anchor['href'], source, level)
            elif item.get('media-type') == 'application/x-dtbncx+xml' and not result['outline']:
                try:
                    ncx = ET.fromstring(archive.read(source))
                except (KeyError, ET.ParseError):
                    continue

                def walk(element, level=0):
                    is_point = element.tag.rsplit('}', 1)[-1] == 'navPoint'
                    if is_point:
                        level += 1
                        label = next((child.text or '' for child in element.iter() if child.tag.rsplit('}', 1)[-1] == 'text'), '')
                        href = next((child.get('src', '') for child in element if child.tag.rsplit('}', 1)[-1] == 'content'), '')
                        outline_entry(label, href, source, level)
                    for child in element:
                        walk(child, level)
                # Prefer EPUB3 navigation when both native TOCs are present.
                if not result['outline']:
                    walk(ncx)
        if not result['outline']:
            result['outline'] = fallback or [{'label': section['title'], 'section': section['n'], 'level': 1} for section in sections if section['title']]
    return result
