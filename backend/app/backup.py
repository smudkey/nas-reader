"""Reconcile backup identities before writing dependent records."""
import hashlib
import json
import re
from collections import defaultdict

from .catalog_metadata import BOOK_TEXT_COLUMNS
from .covers import restore_automatic_covers, restore_manual_covers
from .wishlist import reconcile_wishlist

TABLES = ('books', 'versions', 'pages', 'notes', 'progress', 'shelves', 'preferences',
          'intervals', 'exposures', 'directories', 'removed_books', 'layouts', 'wishlist', 'reading_completions', 'source_names')
DIGEST = re.compile(r'[a-f0-9]{64}')


class IdentityConflict(ValueError):
    """The backup cannot be linked without guessing which book to keep."""


def memberships(value, books):
    ids = json.loads(value)
    if not isinstance(ids, list) or not all(isinstance(item, str) for item in ids):
        raise ValueError('书单格式无效')
    return json.dumps(list(dict.fromkeys(books.get(item, item) for item in ids)), ensure_ascii=False)


def remap_shelves(db, books):
    """Translate existing shelf references even when the stale book row is gone."""
    for row in db.execute('SELECT id,book_ids FROM shelves').fetchall():
        ids = memberships(row['book_ids'], books)
        if json.loads(ids) != json.loads(row['book_ids']):
            db.execute('UPDATE shelves SET book_ids=? WHERE id=?', (ids, row['id']))


def merge_shelf(db, row, books):
    incoming = memberships(row['book_ids'], books)
    current = db.execute('SELECT book_ids FROM shelves WHERE id=?', (row['id'],)).fetchone()
    if current is None:
        db.execute('INSERT INTO shelves(id,name,book_ids) VALUES(?,?,?)', (row['id'], row['name'], incoming))
    else:
        # Local edits and ordering take precedence. Keep backup-only members,
        # including unresolved members that may be found by a future scan.
        merged = list(dict.fromkeys(json.loads(current['book_ids']) + json.loads(incoming)))
        if merged != json.loads(current['book_ids']):
            db.execute('UPDATE shelves SET book_ids=? WHERE id=?', (json.dumps(merged, ensure_ascii=False), row['id']))


def match(db, rows, *, repair=False):
    """Resolve incoming book/version IDs only where the complete evidence is consistent."""
    by_id, by_hash, owned = {}, {}, set()
    for row in db.execute('SELECT id,book_id,hash FROM versions'):
        by_id[row['id']] = row
        by_hash[row['hash']] = row
        owned.add(row['book_id'])
    books = dict(db.execute('SELECT id,title FROM books'))
    removed = {row[0] for row in db.execute('SELECT book_id FROM removed_books')}
    grouped = defaultdict(list)
    seen, seen_hashes = set(), set()
    for row in rows:
        bid, vid, digest = (row.get(k) for k in ('book_id', 'id', 'hash'))
        if (not all(isinstance(value, str) and value for value in (vid, digest))
                or not DIGEST.fullmatch(digest) or vid in seen or digest in seen_hashes
                or (bid is not None and (not isinstance(bid, str) or not bid))):
            raise ValueError('备份原文件标识无效')
        seen.add(vid)
        seen_hashes.add(digest)
        if bid is None:
            continue   # ZIP import manifests are not books.
        grouped[bid].append((vid, digest))
    related = defaultdict(set)
    if repair:
        for table in ('notes', 'intervals', 'exposures'):
            for bid, vid in db.execute(f'SELECT DISTINCT book_id,version_id FROM {table} WHERE version_id IS NOT NULL'):
                if bid in grouped and bid in books and bid not in owned:
                    related[bid].add(vid)
    book_map, version_map = {}, {}
    review = 0
    for bid, files in grouped.items():
        if repair and bid not in books:
            continue
        found = [(vid, by_hash[digest]) for vid, digest in files if digest in by_hash]
        owners = {row['book_id'] for _, row in found}
        id_conflict = any(vid in by_id and by_id[vid]['hash'] != digest for vid, digest in files)
        if id_conflict or None in owners or len(owners) > 1 or (owners and bid not in owners and bid in owned):
            if not repair:
                raise IdentityConflict('同一本备份图书指向多个现有书目，或版本 ID 与文件内容不符。未导入，请先核对这些书目。')
            review += 1
            continue
        if not owners:
            if repair and bid not in owned and bid not in removed:
                review += 1
            continue
        target = next(iter(owners))
        if repair and (target == bid or bid in removed or target in removed
                       or len(found) != len(files)
                       or related[bid].difference({ref for prior, row in found for ref in (prior, row['id'])})):
            if bid != target and bid not in removed:
                review += 1
            continue
        if bid != target:
            book_map[bid] = target
        version_map.update((vid, row['id']) for vid, row in found if vid != row['id'])
    return book_map, version_map, books, review


def repair_plan(db, body):
    rows = body.get('versions')
    if body.get('schema') != 1 or not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise ValueError('请选择原始书库 JSON 备份')
    books, versions, titles, review = match(db, rows, repair=True)
    token = hashlib.sha256(json.dumps([books, versions], sort_keys=True).encode()).hexdigest()
    return books, versions, {
        'plan': token, 'count': len(books), 'needs_review': review,
        'examples': [{'duplicate': titles[bid], 'keep': titles[target]} for bid, target in list(books.items())[:8]],
    }


def adopt_metadata(db, bid, row):
    # Keep the canonical title and edited metadata. Carry forward marks or
    # fill empty fields from the other record where no local value exists.
    db.execute("""UPDATE books SET favorite=MAX(COALESCE(favorite,0),?),
        status=CASE WHEN status='to_read' AND ? IN ('reading','finished') THEN ? ELSE status END
        WHERE id=?""", (int(bool(row.get('favorite'))), row.get('status'), row.get('status'), bid))
    for key in ('author', 'publisher', 'isbn', 'description', 'series', 'year', 'print_pages'):
        if row.get(key):
            db.execute(f"UPDATE books SET {key}=? WHERE id=? AND ({key} IS NULL OR {key}='')", (row[key], bid))
    if row.get('tags') and row['tags'] != '[]':
        current = db.execute('SELECT tags FROM books WHERE id=?', (bid,)).fetchone()[0] or '[]'
        tags = memberships(json.dumps(json.loads(current) + json.loads(row['tags'])), {})
        db.execute('UPDATE books SET tags=? WHERE id=?', (tags, bid))


def collapse(db, books, versions):
    """Repair records inserted by the old restore. Never touch original files."""
    if not books:
        return
    db.execute('CREATE TEMP TABLE backup_book_map(src TEXT PRIMARY KEY, dst TEXT)')
    db.execute('CREATE TEMP TABLE backup_version_map(src TEXT PRIMARY KEY, dst TEXT)')
    db.executemany('INSERT INTO backup_book_map VALUES(?,?)', books.items())
    # A non-identical book ID may still already use its canonical version ID.
    # All version IDs remapped here are orphaned prior to the repair.
    db.executemany('INSERT INTO backup_version_map VALUES(?,?)', versions.items())
    for row in db.execute('SELECT b.* FROM books b JOIN backup_book_map m ON m.src=b.id').fetchall():
        adopt_metadata(db, books[row['id']], dict(row))
    for table in ('notes', 'intervals'):
        db.execute(f"""UPDATE {table} AS t SET book_id=m.dst,
                   version_id=COALESCE((SELECT dst FROM backup_version_map WHERE src=t.version_id),t.version_id)
                   FROM backup_book_map m WHERE t.book_id=m.src""")
    db.execute("""INSERT OR IGNORE INTO exposures
        SELECT v.dst,e.anchor,b.dst,e.words,e.first_at FROM exposures e
        JOIN backup_version_map v ON v.src=e.version_id JOIN backup_book_map b ON b.src=e.book_id
        ORDER BY e.first_at""")
    db.execute("""DELETE FROM exposures WHERE book_id IN (SELECT src FROM backup_book_map)
                  AND version_id IN (SELECT src FROM backup_version_map)""")
    db.execute("""UPDATE exposures AS e SET book_id=m.dst FROM backup_book_map m WHERE e.book_id=m.src""")
    db.execute("""INSERT OR IGNORE INTO progress
        SELECT m.dst,p.position,p.updated FROM progress p JOIN backup_version_map m ON m.src=p.version_id
        ORDER BY p.updated DESC""")
    db.execute('DELETE FROM progress WHERE version_id IN (SELECT src FROM backup_version_map)')
    db.execute("""INSERT OR IGNORE INTO pages
        SELECT m.dst,p.n,p.title,p.text FROM pages p JOIN backup_version_map m ON m.src=p.version_id""")
    db.execute('DELETE FROM pages WHERE version_id IN (SELECT src FROM backup_version_map)')
    db.execute('DELETE FROM layouts WHERE version_id IN (SELECT src FROM backup_version_map)')
    db.execute("""UPDATE wishlist AS w SET book_id=m.dst FROM backup_book_map m WHERE w.book_id=m.src""")
    db.execute("""INSERT OR IGNORE INTO manual_covers
        SELECT b.dst,c.revision,c.source,c.page,COALESCE(v.dst,c.version_id),c.jpeg
        FROM manual_covers c JOIN backup_book_map b ON b.src=c.book_id
        LEFT JOIN backup_version_map v ON v.src=c.version_id""")
    db.execute('UPDATE reading_completions AS c SET book_id=m.dst FROM backup_book_map m WHERE c.book_id=m.src')
    from .accounts import remap
    remap(db,books,versions)
    remap_shelves(db, books)
    db.execute('DELETE FROM books WHERE id IN (SELECT src FROM backup_book_map)')
    db.execute('DROP TABLE backup_book_map')
    db.execute('DROP TABLE backup_version_map')


def restore(db, data, *, source_available):
    columns = {t: tuple(row['name'] for row in db.execute('PRAGMA table_info('+t+')')) for t in TABLES}
    for table in TABLES:
        rows = data.get(table, [])
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError('备份表格式无效')
        for row in rows:
            if set(row) | (set(BOOK_TEXT_COLUMNS) if table == 'books' else set()) != set(columns[table]):
                raise ValueError('备份字段不匹配')
    source_versions = data.get('versions', [])
    books, versions, _, _ = match(db, source_versions)
    legacy_books, legacy_versions, _, _ = match(db, source_versions, repair=True)
    collapse(db, legacy_books, legacy_versions)
    if books:
        remap_shelves(db, books)
    existing_versions = {row[0] for row in db.execute('SELECT id FROM versions')}
    retained = existing_versions | {row[0] for row in db.execute('SELECT DISTINCT version_id FROM pages')}
    write = {t: 'INSERT OR IGNORE INTO '+t+'('+','.join(c)+') VALUES ('+','.join('?' for _ in c)+')'
             for t, c in columns.items()}
    for table in TABLES:
        for original in data.get(table, []):
            row = original.copy()
            if table == 'books':
                bid = row['id']
                if bid in books:
                    adopt_metadata(db, books[bid], row)
                    continue
                row = {**dict.fromkeys(BOOK_TEXT_COLUMNS, ''), **row}
            if table == 'removed_books' and row['book_id'] in books:
                continue  # Do not let a removed alias hide the surviving book.
            if table == 'versions' and row['id'] in versions:
                continue   # Keep the current version ID, source path and access state.
            if table == 'versions':
                if row['id'] in existing_versions:
                    continue   # Existing versions and extracted pages keep their source.
                # The backup contains metadata, not files or derived PDF caches.
                row['derived'] = ''
                row['available'] = int(bool(row['available']) and source_available(row))
            if 'book_id' in row:
                row['book_id'] = books.get(row['book_id'], row['book_id'])
            if 'version_id' in row:
                row['version_id'] = versions.get(row['version_id'], row['version_id'])
            if table == 'source_names' and not db.execute('SELECT 1 FROM versions WHERE id=?',(row['version_id'],)).fetchone():
                continue
            if table == 'shelves':
                merge_shelf(db,row,books)
                continue
            if table == 'layouts' and row['version_id'] in retained:
                continue   # Layout caches are tied to the canonical extracted text.
            db.execute(write[table], [row[key] for key in columns[table]])
    manual = data.get('manual_covers', [])
    if not isinstance(manual, list):
        raise ValueError('备份封面格式无效')
    restore_manual_covers(db, [
        {**r, 'book_id': books.get(r['book_id'], r['book_id']),
         'version_id': versions.get(r['version_id'], r['version_id'])}
        if isinstance(r, dict) and isinstance(r.get('book_id'), str)
        and (r.get('version_id') is None or isinstance(r['version_id'], str)) and 'version_id' in r
        else r for r in manual
    ])
    restore_automatic_covers(db, data.get('automatic_covers', []))
    reconcile_wishlist(db)
    return {'matched_books': len(books), 'repaired_books': len(legacy_books)}
