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
