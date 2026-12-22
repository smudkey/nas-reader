import uuid
import base64
import hashlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def library(tmp_path):
    from app.main import create_app
    app = create_app(tmp_path / "data", [], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as client:
        token = (app.state.store.root / "setup-token.txt").read_text().strip()
        assert client.post("/api/auth/setup", json={"token": token, "password": "OfflineFixture2026!"}).status_code == 200
        assert client.post("/api/upload", files={"file": ("demo.txt", b"Chapter 1\n\nRead offline.")}).is_success
        book = client.get("/api/books").json()["books"][0]
        yield client, book, book["versions"][0]["id"]


def operation(client, version, kind, value, base=None):
    return {
        "id": uuid.uuid4().hex, "library": client.get("/api/mobile/identity").json()["library"],
        "version": version, "kind": kind, "value": value, "base": base,
    }


def test_offline_progress_retry_and_conflict_do_not_overwrite_newer_nas_location(library):
    client, book, version = library
    assert client.get("/api/mobile/state/" + version).json()["progress"] is None
    first = operation(client, version, "progress", {"section": 0, "fraction": .2})
    result = client.post("/api/mobile/sync", json=first)
    assert result.status_code == 200
    base = result.json()["progress"]["updated"]
    assert client.put("/api/progress/" + version, json={"section": 1, "fraction": .8}).is_success
    assert client.post("/api/mobile/sync", json=first).json() == result.json()
    collision = client.post("/api/mobile/sync", json=operation(client, version, "progress", {"section": 0}, base))
    assert collision.json()["outcome"] == "conflict"
    assert client.get("/api/progress/" + version).json()["fraction"] == .8
    forced = operation(client, version, "progress", {"section": 0, "fraction": 1, "completed": True},
                       collision.json()["progress"]["updated"])
    assert client.post("/api/mobile/sync", json=forced).json()["outcome"] == "applied"
    assert client.get("/api/books/" + book["id"]).json()["status"] == "finished"


def test_offline_note_is_applied_once_and_only_to_the_bound_library(library):
    client, book, version = library
    candidate = operation(client, version, "note", {"kind": "annotation", "note": "离线笔记", "anchor": {"section": 0}})
    wrong = {**candidate, "library": uuid.uuid4().hex}
    assert client.post("/api/mobile/sync", json=wrong).status_code == 409
    first = client.post("/api/mobile/sync", json=candidate)
    assert first.is_success
    assert client.post("/api/mobile/sync", json=candidate).json() == first.json()
    assert client.post("/api/mobile/sync", json={**candidate, "value": {"note": "changed"}}).status_code == 409
    notes = client.get("/api/mobile/state/" + version).json()["notes"]
    assert len(notes) == 1 and notes[0]["note"] == "离线笔记"
    with TestClient(client.app) as guest:
        assert guest.get("/api/mobile/identity").status_code == 401
        assert guest.post("/api/mobile/sync", json=candidate, headers={"X-Requested-With": "NASReader"}).status_code == 401


def test_restart_updates_finished_status_without_touching_notes(library):
    client, book, version = library
    path = "/api/progress/" + version
    note = client.post("/api/notes", json={"book_id": book["id"], "version_id": version, "kind": "book", "note": "keep"}).json()
    start = {"section": 0, "mode": "text", "fraction": 0}
    client.put(path, json={**start, "fraction": 1, "completed": True}).raise_for_status()
    client.put(path, json=start).raise_for_status()
    assert client.get("/api/books/" + book["id"]).json()["status"] == "finished"
    client.put(path, json={**start, "restart": True}).raise_for_status()
    assert client.get(path).json() == start
    assert client.get("/api/books/" + book["id"]).json()["status"] == "reading"
    client.put(path, json={**start, "fraction": 1, "completed": True}).raise_for_status()
    remote = client.get("/api/mobile/state/" + version).json()
    op = operation(client, version, "progress", {**start, "restart": True}, remote["progress"]["updated"])
    result = client.post("/api/mobile/sync", json=op).json()
    assert result["outcome"] == "applied" and result["status"] == "reading"
    assert client.get(path).json() == start
    assert client.get("/api/mobile/state/" + version).json()["notes"][0]["id"] == note["id"]


def test_native_epub_location_keeps_its_mode_and_cfi(library):
    client, _, version = library
    position = {"section": 0, "mode": "epub", "cfi": "epubcfi(/6/2!/4/2:5)", "fraction": .45}
    result = client.post("/api/mobile/sync", json=operation(client, version, "progress", position))
    assert result.status_code == 200
    assert client.get("/api/progress/" + version).json() == position


def test_important_highlight_spans_paragraphs_and_keeps_its_remark_after_sync(library):
    client, book, version = library
    anchor = {"section": 0, "offset": 1, "textOffset": 2, "endSection": 0, "endOffset": 2, "endTextOffset": 7, "mode": "text"}
    value = {"kind": "highlight", "quote": "first\nsecond", "anchor": anchor, "page": 1, "important": True}
    online = client.post("/api/notes", json={**value, "book_id": book["id"], "version_id": version}).json()
    assert online["important"] == 1 and online["anchor"] == anchor
    candidate = operation(client, version, "note", value)
    first = client.post("/api/mobile/sync", json=candidate).json()
    assert first["note"]["important"] == 1 and first["note"]["anchor"] == anchor
    assert client.post("/api/mobile/sync", json=candidate).json() == first
    changed = client.patch("/api/notes/"+online["id"], json={"note": "自己的理解", "revision": online["revision"]}).json()
    assert changed["kind"] == "highlight" and changed["important"] == 1
    assert changed["note"] == "自己的理解"


def test_pdf_text_exchange_reuses_same_original_and_preserves_existing_pages(library):
    from io import BytesIO
    from pypdf import PdfWriter
    client, _, _ = library
    writer = PdfWriter()
    for _ in range(3):
        writer.add_blank_page(220, 280)
    stream = BytesIO()
    writer.write(stream)
    file = stream.getvalue()
    book = client.post("/api/upload", files={"file": ("pages.pdf", file)}).json()
    version = book["versions"][0]["id"]
    client.app.state.store.run("UPDATE pages SET text=? WHERE version_id=? AND n=0", ("NAS 已识别文字", version))
    payload = {"library": client.get("/api/mobile/identity").json()["library"],
               "digest": hashlib.sha256(file).hexdigest(), "page_count": 3}
    path = "/api/mobile/pdf-text"
    initial = client.post(path, json={**payload, "action": "inventory", "want": [1, 2]})
    assert initial.json() == {"version": version, "available": [1], "texts": [{"page": 1, "text": "NAS 已识别文字"}]}
    # Incremental transfers reuse only the layout of this exact PDF.
    import json
    from app.structure import layout_source_key
    store = client.app.state.store
    hints = [{"paragraph": 0, "firstIndent": 2, "pdfBox": [.15, .12, .68, .02]}]
    key = layout_source_key({"format": "pdf", "hash": payload["digest"]})
    store.run("INSERT OR REPLACE INTO layouts(version_id,source_hash,value) VALUES(?,?,?)",
              (version, key, json.dumps({"sections": {"0": hints, "1": [{"paragraph": 5}]}})))
    for want in ([1], [1, 2]):
        reply = client.post(path, json={**payload, "action": "pull", "want": want}).json()
        assert reply["texts"] == [{"page": 1, "text": "NAS 已识别文字", "structure": hints}]
    store.run("UPDATE layouts SET source_hash='old' WHERE version_id=?", (version,))
    assert "structure" not in client.post(path, json={**payload, "action": "inventory", "want": [1]}).json()["texts"][0]
    batch = {"action": "push", "version": version,
             "changes": [{"page": 1, "text": "不能覆盖"}, {"page": 2, "text": "手机新识别的正文"}]}
    first = client.post(path, json={**payload, **batch})
    assert first.json() == {"available": [1, 2], "written": 1}
    assert client.post(path, json={**payload, **batch}).json() == {"available": [1, 2], "written": 0}
    pulled = client.post(path, json={**payload, "version": version, "action": "pull", "want": [2, 1, 3]}).json()
    assert [item["text"] for item in pulled["texts"]] == ["手机新识别的正文", "NAS 已识别文字"]
    sections = client.get("/api/versions/" + version + "/content").json()
    assert sections["version"]["text_pages"] == 2
    assert sections["sections"][1]["text"] == "手机新识别的正文"
    assert client.post(path, json={**payload, **batch, "digest": "a" * 64}).status_code == 404
    assert client.post(path, json={**payload, **batch, "page_count": 4}).status_code == 409


def test_offline_edit_updates_existing_note_and_retries_without_incrementing_revision(library):
    client, book, version = library
    note = client.post("/api/notes", json={"book_id": book["id"], "version_id": version, "note": "old"}).json()
    value = {"target": note["id"], "revision": 1, "note": "edited", "kind": note["kind"]}
    edit = operation(client, version, "note-edit", value)
    result = client.post("/api/mobile/sync", json=edit)
    assert result.status_code == 200
    assert client.post("/api/mobile/sync", json=edit).json() == result.json()
    notes = client.get("/api/notes").json()
    assert [(n["id"], n["note"], n["revision"]) for n in notes] == [(note["id"], "edited", 2)]


def test_offline_edit_conflict_preserves_both_versions_with_one_copy(library):
    client, book, version = library
    note = client.post("/api/notes", json={"book_id": book["id"], "version_id": version, "note": "old"}).json()
    assert client.patch("/api/notes/" + note["id"], json={"revision": 1, "note": "desktop edit"}).is_success
    edit = operation(client, version, "note-edit", {"target": note["id"], "revision": 1, "note": "phone edit", "kind": note["kind"]})
    result = client.post("/api/mobile/sync", json=edit)
    assert result.status_code == 200
    assert result.json()["copied"] is True
    assert client.post("/api/mobile/sync", json=edit).json() == result.json()
    assert {n["note"] for n in client.get("/api/notes").json()} == {"desktop edit", "phone edit"}


def test_mobile_import_is_resumable_and_skips_identical_nas_books(library):
    client, _, _ = library
    data = b"New local book, synced once"
    payload = {"library": client.get("/api/mobile/identity").json()["library"],
               "digest": hashlib.sha256(data).hexdigest(), "filename": "mobile demo.txt", "size": len(data)}
    def send(action, **extra):
        response = client.post("/api/mobile/import", json={**payload, "action": action, **extra})
        assert response.is_success, response.text
        return response.json()
    assert send("start")["offset"] == 0
    chunk = base64.b64encode(data[:10]).decode()
    assert send("chunk", offset=0, data=chunk)["offset"] == 10
    assert send("chunk", offset=0, data=chunk)["offset"] == 10
    assert send("start")["offset"] == 10
    assert send("chunk", offset=10, data=base64.b64encode(data[10:]).decode())["offset"] == len(data)
    uploaded = send("finish")
    assert uploaded["outcome"] == "added"
    skipped = send("start")
    assert skipped["outcome"] == "existing"
    assert skipped["version"] == uploaded["version"]
    assert len(client.get("/api/books").json()["books"]) == 2
    assert client.get("/api/books/" + uploaded["book"]).json()["title"] == "mobile demo"


def test_phone_repair_relinks_missing_bytes_but_respects_removal(library):
    client, book, version = library
    data = b"Chapter 1\n\nRead offline."
    payload = {"library": client.get("/api/mobile/identity").json()["library"],
               "digest": hashlib.sha256(data).hexdigest(), "filename": "copy.txt", "size": len(data)}
    def send(action, **extra):
        return client.post("/api/mobile/import", json={**payload, "action": action, **extra})

    assert client.post("/api/books/remove", json={"book_ids": [book["id"]]}).is_success
    assert send("start").status_code == 409
    assert client.post("/api/books/restore", json={"book_ids": [book["id"]]}).is_success
    store = client.app.state.store
    from pathlib import Path
    original = Path(store.one("SELECT path FROM versions WHERE id=?", (version,))["path"])
    original.rename(original.with_suffix(".missing"))
    assert send("start").json() == {"outcome": "pending", "offset": 0}
    assert send("chunk", offset=0, data=base64.b64encode(data).decode()).is_success
    assert send("finish").json()["version"] == version
    assert send("start").json()["outcome"] == "existing"
    assert len(client.get("/api/books").json()["books"]) == 1
    assert Path(store.one("SELECT path FROM versions WHERE id=?", (version,))["path"]).read_bytes() == data


def test_phone_finish_permission_failure_keeps_verified_part_for_retry(library, monkeypatch):
    from pathlib import Path
    client, _, _ = library
    data = b"Preserve this mobile upload after an app user change"
    payload = {"library": client.get("/api/mobile/identity").json()["library"],
               "digest": hashlib.sha256(data).hexdigest(), "filename": "resume.txt", "size": len(data)}
    def send(action, **extra):
        return client.post("/api/mobile/import", json={**payload, "action": action, **extra})

    assert send("chunk", offset=0, data=base64.b64encode(data).decode()).is_success
    real_replace = Path.replace
    def blocked(path, target):
        if path.suffix == ".part" and target.parent.name == "uploads":
            raise PermissionError("restricted test path")
        return real_replace(path, target)
    with monkeypatch.context() as patch:
        patch.setattr(Path, "replace", blocked)
        error = send("finish")
        assert error.status_code == 503
        assert "uploads" in error.json()["detail"] and "restricted test path" not in error.text
    assert send("start").json()["offset"] == len(data)
    assert send("finish").json()["outcome"] == "added"
    assert send("start").json()["outcome"] == "existing"
