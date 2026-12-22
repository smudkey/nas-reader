import copy
import hashlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def library(tmp_path):
    from app.main import create_app

    app = create_app(tmp_path, [], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as http:
        token = (tmp_path / "setup-token.txt").read_text().strip()
        http.post("/api/auth/setup", json={"token": token, "password": "backup-fixture-password"}).raise_for_status()
        yield http, app.state.store


def snapshot(http):
    return http.get("/api/backup").raise_for_status().json()


def same_file_from_another_library(http):
    contents = b"First edition of the same ebook."
    current = http.post("/api/upload", files={"file": ("Same title.txt", contents)}).raise_for_status().json()
    backup = copy.deepcopy(snapshot(http))
    t = backup["tables"]
    source_id, source_vid = "old-book", "old-version"
    current_version = t["versions"][0]
    original_path = current_version["path"]
    assert current_version["hash"] == hashlib.sha256(contents).hexdigest()
    t["books"][0].update(id=source_id, favorite=1, status="reading")
    current_version.update(id=source_vid, book_id=source_id, path="/old-mount/Same title.txt")
    t["notes"] = [dict(id="note-from-backup", book_id=source_id, version_id=source_vid, kind="note",
                       quote="", note="Keep this note", page=1, anchor="{}", color="yellow",
                       important=0, revision=1, created="2026-01-01", updated="2026-01-01")]
    t["progress"] = [dict(version_id=source_vid, position='{"section":1}', updated="2026-01-01")]
    t["shelves"] = [dict(id="shelf-from-backup", name="My shelf", book_ids='["old-book"]')]
    return current["id"], t["versions"][0]["hash"], original_path, backup


def test_restore_merges_file_hash_before_creating_books_and_rebinds_references(library):
    http, store = library
    bid, _, path, backup = same_file_from_another_library(http)
    canonical_vid = store.one("SELECT id FROM versions WHERE book_id=?", (bid,))["id"]
    for _ in range(2):
        response = http.post("/api/restore", json=backup).raise_for_status().json()
        assert response["matched_books"] == 1
    book = http.get("/api/books/" + bid).raise_for_status().json()
    assert len(book["versions"]) == 1 and book["versions"][0]["path"] == path
    assert book["progress"]["version_id"] == canonical_vid
    assert book["progress"]["position"]["section"] == 1
    assert book["status"] == "reading" and book["favorite"]
    assert http.get("/api/books").json()["counts"]["books"] == 1
    assert store.one("SELECT book_id,version_id FROM notes WHERE id='note-from-backup'") == {
        "book_id": bid, "version_id": canonical_vid,
    }
    assert http.get("/api/shelves").json()[0]["book_ids"] == [bid]


def test_legacy_repair_uses_original_backup_without_importing_books(library):
    http, store = library
    bid, _, path, backup = same_file_from_another_library(http)
    canonical_vid = store.one("SELECT id FROM versions WHERE book_id=?", (bid,))["id"]
    with store.db() as db:
        for table in ("books", "notes", "progress", "shelves"):
            for row in backup["tables"][table]:
                db.execute("INSERT INTO "+table+" ("+",".join(row)+") VALUES ("+",".join("?" for _ in row)+")",
                           list(row.values()))
    assert http.get("/api/books").json()["counts"]["books"] == 2
    proof = {"schema": 1, "versions": [{k: v[k] for k in ("id", "book_id", "hash")}
                                       for v in backup["tables"]["versions"]]}
    proof["versions"].append(dict(id="new-vid", book_id="new-book", hash="f"*64))
    preview = http.post("/api/backup/duplicates/preview", json=proof).raise_for_status().json()
    assert preview["count"] == 1
    assert http.get("/api/books").json()["counts"]["books"] == 2
    bad = http.post("/api/backup/duplicates/repair", json={**proof, "plan": "stale"})
    assert bad.status_code == 409
    result = http.post("/api/backup/duplicates/repair", json={**proof, "plan": preview["plan"]})
    assert result.raise_for_status().json()["merged"] == 1
    assert http.get("/api/books").json()["counts"]["books"] == 1
    assert store.one("SELECT version_id FROM progress")["version_id"] == canonical_vid
    assert store.one("SELECT book_id,version_id FROM notes") == {"book_id": bid, "version_id": canonical_vid}
    assert http.get("/api/shelves").json()[0]["book_ids"] == [bid]
    assert store.one("SELECT path FROM versions")["path"] == path
    assert http.post("/api/backup/duplicates/preview", json=proof).json()["count"] == 0


def test_same_title_different_content_is_not_merged(library):
    http, _ = library
    _, _, _, backup = same_file_from_another_library(http)
    backup["tables"]["versions"][0]["hash"] = hashlib.sha256(b"A different edition.").hexdigest()
    assert http.post("/api/restore", json=backup).raise_for_status().json()["matched_books"] == 0
    assert http.get("/api/books").json()["counts"]["books"] == 2


def test_ambiguous_backup_is_rejected_without_partial_changes(library):
    http, _ = library
    bid, _, _, backup = same_file_from_another_library(http)
    other = http.post("/api/upload", files={"file": ("variant.txt", b"Another independent book.")}).raise_for_status().json()
    existing = snapshot(http)
    second = next(v for v in existing["tables"]["versions"] if v["book_id"] == other["id"])
    backup["tables"]["versions"].append({**second, "id": "second-source-file", "book_id": "old-book"})
    assert http.post("/api/restore", json=backup).status_code == 409
    assert http.get("/api/books/" + bid).json()["status"] == "to_read"
    assert snapshot(http)["tables"] == existing["tables"]


def test_archive_manifest_is_not_a_book_identity(library):
    http, store = library
    store.run("INSERT INTO versions(id,book_id,hash,path,format) VALUES(?,NULL,?,?,'zip')",
              ("fixture-zip", "a"*64, "/library/books.zip"))
    assert http.post("/api/restore", json=snapshot(http)).raise_for_status().json()["matched_books"] == 0
    assert http.get("/api/books").json()["counts"]["archives"] == 1


def test_restore_rebinds_existing_shelves_and_keeps_unavailable_members_in_order(library):
    http, store = library
    bid, _, _, backup = same_file_from_another_library(http)
    existing = http.post("/api/upload", files={"file": ("Same title.txt", b"Another edition, not a match.")}).raise_for_status().json()
    existing_id = existing["id"]
    store.run("INSERT INTO shelves VALUES(?,?,?)",
              ("shelf-from-backup", "Current shelf name", f'["{existing_id}","old-book","unresolved","{bid}"]'))
    store.run("INSERT INTO shelves VALUES(?,?,?)", ("another-shelf", "Another shelf", '["old-book"]'))
    missing = {**backup["tables"]["books"][0], "id": "missing-book", "title": "Missing book"}
    backup["tables"]["books"].append(missing)
    missing_file = b"Same original file after being restored to a new directory."
    backup["tables"]["versions"].append({**backup["tables"]["versions"][0], "id": "missing-version",
                                         "book_id": missing["id"], "hash": hashlib.sha256(missing_file).hexdigest(),
                                         "path": "/old-mount/missing.txt"})
    backup["tables"]["shelves"][0]["book_ids"] = '["old-book","missing-book"]'
    for _ in range(2):
        http.post("/api/restore", json=backup).raise_for_status()
    shelves = {row["id"]: row for row in http.get("/api/shelves").json()}
    assert shelves["shelf-from-backup"]["name"] == "Current shelf name"
    assert shelves["shelf-from-backup"]["book_ids"] == [existing_id, bid, "unresolved", "missing-book"]
    assert shelves["another-shelf"]["book_ids"] == [bid]
    missing_record = next(row for row in http.get("/api/books").json()["books"] if row["id"] == "missing-book")
    assert missing_record["versions"][0]["available"] is False
    recovered = http.post("/api/upload", files={"file": ("Moved file.txt", missing_file)}).raise_for_status().json()
    assert recovered["id"] == "missing-book"
    assert recovered["versions"][0]["available"] is True
    assert next(row for row in http.get("/api/shelves").json() if row["id"] == "shelf-from-backup")["book_ids"][-1] == "missing-book"

def test_partial_backup_rebinds_only_selected_records(library):
    http, store = library
    bid, _, _, backup = same_file_from_another_library(http)
    backup['tables']['pages'] = [{'text': 'legacy extracted text'}]
    backup['tables']['layouts'] = [{'value': 'legacy layout'}]
    http.post('/api/restore?items=notes', json=backup).raise_for_status()
    assert store.one('SELECT book_id FROM notes')['book_id'] == bid
    assert not store.one('SELECT * FROM progress') and not store.one('SELECT * FROM shelves')
    assert not store.one('SELECT favorite FROM books')['favorite']
    for endpoint in ('/api/backup', '/api/backup/download'):
        partial = http.get(endpoint+'?items=notes').raise_for_status().json()
        assert set(partial['tables']) == {'notes', 'book_refs'}
        assert set(partial['tables']['book_refs'][0]) == {'id','book_id','hash'}
        assert http.get(endpoint+'?items=pages,layouts').status_code == 400
        assert http.get(endpoint+'?items=').status_code == 400
        assert not {'pages','layouts'} & http.get(endpoint).json()['tables'].keys()
    store.run('DELETE FROM notes')
    http.post('/api/restore', json=partial).raise_for_status()
    assert store.one('SELECT book_id FROM notes')['book_id'] == bid
    store.run('DELETE FROM notes')
    partial['tables']['book_refs'][0]['hash'] = 'f'*64
    assert http.post('/api/restore', json=partial).json()['skipped'] == 1
    assert not store.one('SELECT * FROM notes')


def test_preview_is_bound_to_last_selection(library):
    import json
    http, store = library
    bid, _, _, backup = same_file_from_another_library(http)
    response = http.post('/api/restore/preview?choose=true', files={'file':('test.json', json.dumps(backup))})
    path = '/api/restore/'+response.json()['attempt']
    assert http.get(path).json()['state'] == 'choosing'
    assert http.post(path+'/apply').status_code == 409
    assert http.post(path+'/select?items=layouts').status_code == 400
    http.post(path+'/select?items=notes').raise_for_status()
    assert http.get(path).json()['notes'] == 1
    http.post(path+'/select?items=shelves,progress').raise_for_status()
    plan = http.get(path).json()
    assert plan['notes'] == 0 and plan['shelves'] == plan['progress'] == 1
    assert not store.one('SELECT * FROM progress')
    http.post(path+'/apply').raise_for_status()
    assert http.get(path).json()['state'] == 'done'
    assert http.get('/api/shelves').json()[0]['book_ids'] == [bid]
    assert not store.one('SELECT * FROM notes')
    assert not {'pages','layouts'} & http.get('/api/restore/previous').json()['tables'].keys()


def test_background_export_is_session_bound_and_reusable(library):
    http, _ = library
    task = http.post('/api/backup/task?items=shelves,progress').raise_for_status().json()
    url = '/api/backup/task/file?attempt='+task['id']
    assert http.get('/api/backup/task').json()['percent'] == 100
    with TestClient(http.app, headers={'X-Requested-With':'NASReader'}) as other:
        other.post('/api/auth/login',json={'password':'backup-fixture-password'}).raise_for_status()
        assert other.get(url).status_code == 404
    first = http.get(url).raise_for_status()
    assert set(first.json()['tables']) == {'shelves','progress','book_refs'}
    assert first.content == http.get(url).content
    http.delete('/api/backup/task?attempt='+task['id']).raise_for_status()
    assert http.get(url).status_code == 404

def test_personal_records_round_trip_without_paths_or_book_data(library):
    http, store = library
    bid, _, _, backup = same_file_from_another_library(http)
    http.post('/api/restore',json=backup).raise_for_status()
    fields = 'notes,progress,stats,preferences,shelves,wishlist'
    result = http.get('/api/backup/download?items='+fields).raise_for_status().json()
    assert not {'books','versions','manual_covers','directories','pages','layouts'} & result['tables'].keys()
    assert [r['book_id'] for r in result['tables']['book_refs']] == [bid]
    for table in ('notes','shelves','progress'):
        store.run('DELETE FROM '+table)
    assert http.post('/api/restore',json=result).raise_for_status().json()['skipped'] == 0
    assert http.get('/api/shelves').json()[0]['book_ids'] == [bid]
    assert store.one('SELECT book_id FROM notes')['book_id'] == bid
    assert store.one('SELECT version_id FROM progress')


def test_background_error_is_visible_and_can_be_dismissed(library,monkeypatch):
    from app import backup_export
    import errno
    http, _ = library
    def full(*args,**kwargs):
        raise OSError(errno.ENOSPC, 'internal fixture path')
    with monkeypatch.context() as patch:
        patch.setattr(backup_export,'write_snapshot',full)
        http.post('/api/backup/task?items=covers').raise_for_status()
    job = http.get('/api/backup/task').json()
    assert job['state']=='failed' and '空间不足' in job['detail']
    assert 'fixture' not in job['detail']
    http.delete('/api/backup/task?attempt='+job['id']).raise_for_status()
    assert http.get('/api/backup/task').json()['state']=='idle'
