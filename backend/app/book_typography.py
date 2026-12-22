"""Compact whole-book evidence for the reader, independent of screen size.

The client also collects this histogram for locally imported books. Only
counts travel with a chapter window, never passages from unrelated chapters.
"""
import math
import re
import unicodedata
from collections import defaultdict

NUMBER = re.compile(r'^(?:[0-9０-９]{1,3}[.．、)）]|[（(][0-9０-９]{1,3}[）)])(?![0-9０-９])\s*(?=\S)')
LABEL = re.compile(r'^(?:附?[图表圖]\s*[0-9０-９一二三四五六七八九十]|图注|表注|资料来源|数据来源|来源[:：]|Fig(?:ure)?\.?\s*\d|Table\s*\d)', re.I)
END = re.compile(r'[。！？；：.!?;:][”」』]?\Z')


def collect_typography(sections, layout, fmt, cancelled=None):
    styles = {}
    edges = defaultdict(list)
    for section in sections:
        if cancelled and cancelled():
            raise InterruptedError('排版提取已取消')
        n = section['n']
        hints = layout['sections'].get(str(n), [])
        if not hints:
            continue
        lines = re.findall(r'[^\n]+', section['text'])
        seen = set()
        for i, h in enumerate(hints):
            p = h['paragraph']
            illustration = fmt == 'epub' and h.get('imagesBefore') and h.get('align') == 'center' and h.get('kind') == 'paragraph'
            if p >= len(lines) or h.get('figure') or h.get('pdfSplit') or (h.get('caption') and not illustration) or h.get('marker'):
                continue
            kind = h.get('kind', 'paragraph')
            if kind != 'paragraph' and not (fmt == 'pdf' and kind == 'heading'):
                continue
            raw = lines[p].strip()
            size = h.get('fontScale', 1)
            box = h.get('pdfBox')
            if fmt == 'pdf' and box and len(lines) >= 3 and size <= 1.05 and kind != 'heading' and (
                    p == 0 and box[1] <= .105 or p == len(lines)-1 and box[1] >= .895):
                label = unicodedata.normalize('NFKC', raw)
                counter = re.match(r'^(\d{1,5})[\s·|—–-]+(.+)$|^(.+?)[\s·|—–-]+(\d{1,5})$', label)
                offset = None
                if counter:
                    value = int(counter[1] or counter[4])
                    if 1800 <= value <= 2199:
                        continue
                    offset = value - n
                    label = counter[2] or counter[3]
                name = re.sub(r'\s+', '', label)
                if 2 <= len(name) <= 64 and not END.search(name) and any(c.isalpha() for c in name):
                    edges[p == 0, name, offset].append((n, h))
                continue
            named = illustration and (h.get('caption') or LABEL.match(raw))
            if not named and (not raw or LABEL.match(raw) or '|' in raw or '\t' in raw or not re.search(r'[a-zA-Z\u3400-\u9fff]', raw)):
                continue
            key = f"{math.floor(size * 20 + .5)}:{int(h.get('weight', 400) >= 600)}:{int(h.get('align') == 'center')}"
            number = NUMBER.match(raw)
            if number:
                marker = number[0]
                key += (':pair' if marker[0] in '(（' else ':dot' if re.search(r'[.．]', marker)
                        else ':comma' if '、' in marker else ':close')
            row = styles.setdefault(key, dict(count=0, sections=0, short=0, distinct=set(), body=0, numbers=0, entries=0, captions=0))
            if key not in seen:
                row['sections'] += 1
                seen.add(key)
            row['count'] += 1
            if named:
                row['captions'] += 1
            elif number:
                row['numbers'] += 1
                if END.search(raw) or len(raw) >= 36:
                    row['entries'] += 1
            elif len(raw) >= 24 and h.get('align') not in ('center', 'right', 'end'):
                row['body'] += min(160, len(raw))
            elif (2 <= len(raw) <= 23 and not re.search(r'[，。；：！？,;:!?…]|\.$', raw)
                  and not h.get('joinPrevious') and not (h.get('group') and i+1 < len(hints)
                  and h['group'] == hints[i+1].get('group'))):
                row['short'] += 1
                if len(row['distinct']) < 3:
                    row['distinct'].add(raw)
    for row in styles.values():
        row['distinct'] = len(row['distinct'])
    # Only mark a physical edge, not every occurrence of the same words.
    for matches in edges.values():
        if len({n for n, _ in matches}) >= 3:
            for _, hint in matches:
                hint['runningMargin'] = True
    return styles
