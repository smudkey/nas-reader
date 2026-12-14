"""Cross-device page starts. Coordinates match textWindow.referenceTextPages."""
from functools import lru_cache
import re

MISSING = '这一部分尚无可用文字。可切换原页阅读，或完成文字识别后重新打开。'


def page_starts(rows):
    # Never split a UTF-16 surrogate pair. Newlines delimit paragraphs and do
    # not consume the 480-unit budget. The optional title belongs to page one.
    left = 480
    starts = [[0, 0, 0]]
    for section, text in rows:
        for paragraph, line in enumerate(re.findall(r'[^\n]+', text or '') or [MISSING]):
            data = line.encode('utf-16-le')
            offset, size = 0, len(data) // 2
            while offset < size:
                if not left or left == 1 and 0xd8 <= data[offset * 2 + 1] <= 0xdb:
                    starts.append([section, paragraph, offset])
                    left = 480
                take = min(left, size - offset)
                if 0xd8 <= data[(offset + take) * 2 - 1] <= 0xdb:
                    take -= 1
                left -= take
                offset += take
    return starts


@lru_cache(maxsize=8)
def _static_pages(store, vid, digest):
    # Only immutable extraction results are cached. Never cache source text.
    with store.db() as db:
        return page_starts(db.execute('SELECT n,text FROM pages WHERE version_id=? ORDER BY n', (vid,)))


@lru_cache(maxsize=8)
def _markdown_links(store, vid, digest):
    # Return only candidate headings and identifiers; slug generation is
    # shared by online and local readers, including duplicate heading names.
    result, continuations = [], {}
    fence = None
    with store.db() as db:
        for section, text in db.execute('SELECT n,text FROM pages WHERE version_id=? ORDER BY n', (vid,)):
            if fence:
                continuations[section] = fence
            for paragraph, line in enumerate(re.findall(r'[^\n]+', text or '')):
                marker = re.match(r'^ {0,3}(\x60{3,}|~{3,})(.*)$', line)
                if marker:
                    token = marker[1]
                    if not fence:
                        fence = token
                    elif token.startswith(fence) and not marker[2].strip():
                        fence = None
                elif not fence and re.match(r'^\s*(?:#{1,6}\s|\[\^[^]]+\]:|<(?:a|span|h[1-6])\s)', line, re.I):
                    result.append([section, paragraph, line[:512]])
    return result, continuations


def initial_fence(store, version, section):
    return _markdown_links(store, version['id'], version['hash'])[1].get(section)


def reading_map(store, version):
    vid = version['id']
    titles = [row['title'] or '' for row in store.rows(
        'SELECT title FROM pages WHERE version_id=? ORDER BY n', (vid,))]
    if version['format'] == 'pdf':
        starts = [[n, 0, 0] for n in range(len(titles))]
    else:
        starts = _static_pages(store, vid, version['hash'])
    result = {'titles': titles, 'starts': starts}
    if version['format'] in ('md', 'markdown'):
        result['links'], fences = _markdown_links(store, vid, version['hash'])
        result['continuations'] = list(fences)
    return result
