import base64
import io
from pathlib import Path
import shutil
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject


@pytest.fixture
def library(tmp_path):
    from app.main import create_app

    app = create_app(tmp_path / "data", [tmp_path / "library"], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as client:
        token = (app.state.store.root / "setup-token.txt").read_text().strip()
        client.post("/api/auth/setup", json={"token": token, "password": "secure-cover-password"}).raise_for_status()
        yield client


def image(color, fmt="PNG"):
    out = io.BytesIO()
    Image.new("RGB", (240, 360), color).save(out, fmt)
    return out.getvalue()


def color(content):
    with Image.open(io.BytesIO(content)) as cover:
        assert cover.format == "JPEG"
        assert len(content) <= 90 * 1024
        assert max(cover.size) <= 560
        return cover.getpixel((40, 40))


def epub(declaration):
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as archive:
        archive.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>')
        meta = '<meta name="cover" content="declared"/>' if declaration == "epub2" else ""
        props = 'properties="cover-image"' if declaration == "epub3" else ""
        href = "https://example.test/cover.png" if declaration == "remote" else "media/My%20Cover.png"
        if declaration == "remote":
            props = 'properties="cover-image"'
        archive.writestr("OPS/book.opf", f'<package xmlns="http://www.idpf.org/2007/opf"><metadata>{meta}</metadata><manifest><item id="wrong" href="other.png" media-type="image/png"/><item id="declared" href="{href}" media-type="image/png" {props}/></manifest></package>')
        archive.writestr("OPS/other.png", image("blue"))
        archive.writestr("OPS/media/My Cover.png", image("red"))
    return raw.getvalue()


def upload(client, name, data):
    return client.post("/api/upload", files={"file": (name, data)}).raise_for_status().json()


def worker(client):
    from app.worker import process_one
    from app.covers import backfill_one

    store, roots = client.app.state.store, client.app.state.roots
    while process_one(store, roots):
        pass
    return backfill_one(store, roots)


@pytest.mark.parametrize("spec", ["epub2", "epub3"])
def test_import_uses_declared_epub_cover_immediately_and_manual_reset_restores_it(library, spec):
    original = epub(spec)
    book = upload(library, "cover.epub", original)
    bid = book["id"]
    path = f"/api/books/{bid}/cover"
    assert book["cover"]["state"] == "ready"
    assert not worker(library)
    metadata = library.get("/api/books").json()["books"][0]["cover"]
    assert metadata == {"state": "ready", "source": "epub", "revision": metadata["revision"]}
    first = library.get(path).raise_for_status()
    assert first.headers["content-type"] == "image/jpeg"
    assert "private" in first.headers["cache-control"]
    assert color(first.content)[0] > 240
    assert library.get(path, headers={"If-None-Match": first.headers["etag"]}).status_code == 304

    override = library.post(path, json={"action": "upload", "image": base64.b64encode(image("blue")).decode()}).raise_for_status().json()
    assert override["source"] == "upload" and override["revision"] != metadata["revision"]
    assert library.get(path, headers={"If-None-Match": first.headers["etag"]}).status_code == 200
    assert not worker(library)
    assert color(library.get(path).content)[2] > 240
    assert library.post(path, json={"action": "reset"}).raise_for_status().json() == metadata
    assert Path(book["versions"][0]["path"]).read_bytes() == original


@pytest.mark.parametrize("spec", ["none", "remote"])
def test_epub_without_an_embedded_cover_stays_missing_after_one_attempt(library, spec):
    book = upload(library, "no-cover.epub", epub(spec))
    assert book["cover"] == {"state": "missing"}
    assert not worker(library)
    assert library.get("/api/books/" + book["id"]).json()["cover"] == {"state": "missing"}


def test_uploaded_pdf_has_first_page_thumbnail_before_worker_runs(library, monkeypatch):
    from app import covers

    pdf = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(220, 320)
    writer.write(pdf)
    received = []

    def render(path, page):
        assert path.read_bytes() == pdf.getvalue()
        received.append(page)
        return image("red", "JPEG")

    monkeypatch.setattr(covers, "render_pdf_page", render)
    book = upload(library, "instant-cover.pdf", pdf.getvalue())
    assert (book["cover"]["state"], book["cover"]["source"]) == ("ready", "pdf")
    assert library.app.state.store.one("SELECT status FROM jobs")["status"] == "queued"
    assert color(library.get(f"/api/books/{book['id']}/cover").raise_for_status().content)[0] > 240
    upload(library, "duplicate.pdf", pdf.getvalue())
    assert received == [1]


def test_scan_saves_cover_before_finishing_its_scan_job(library, monkeypatch):
    from app import covers
    from app.worker import process_one

    root = library.app.state.roots[0]
    root.mkdir(exist_ok=True)
    writer = PdfWriter()
    writer.add_blank_page(220, 320)
    writer.write(root / "scanned.pdf")
    monkeypatch.setattr(covers, "render_pdf_page", lambda path, page: image("blue", "JPEG"))
    directory = library.post("/api/directories", json={"path": str(root)}).raise_for_status().json()
    library.post("/api/jobs", json={"type": "scan", "directory_id": directory["id"]}).raise_for_status()
    assert process_one(library.app.state.store, library.app.state.roots)
    book = library.get("/api/books").raise_for_status().json()["books"][0]
    assert book["cover"]["state"] == "ready"
    assert color(library.get(f"/api/books/{book['id']}/cover").raise_for_status().content)[2] > 240


def test_legacy_pdf_failures_are_requeued_only_once(library, monkeypatch):
    from app import covers
    from app.storage import Store

    monkeypatch.setattr(covers, "render_pdf_page", lambda path, page: image("blue", "JPEG"))
    writer = PdfWriter()
    writer.add_blank_page(220, 320)
    pdf = io.BytesIO()
    writer.write(pdf)
    book = upload(library, "older.pdf", pdf.getvalue())
    vid = book["versions"][0]["id"]
    store = library.app.state.store
    store.run("INSERT OR REPLACE INTO automatic_covers(version_id,retry_after) VALUES(?,NULL)", (vid,))
    store.run("PRAGMA user_version=0")
    assert library.get(f"/api/books/{book['id']}").json()["cover"] == {"state": "missing"}
    Store(store.root)
    assert library.get(f"/api/books/{book['id']}").json()["cover"] == {"state": "pending"}
    assert worker(library)
    assert color(library.get(f"/api/books/{book['id']}/cover").raise_for_status().content)[2] > 240
    store.run("UPDATE automatic_covers SET jpeg=NULL,revision=NULL,retry_after=NULL WHERE version_id=?", (vid,))
    Store(store.root)
    assert not worker(library)


def test_mobile_cover_writes_require_library_and_auth_and_read_is_bounded(library):
    book = upload(library, "cover.txt", b"Chapter 1")
    bid = book["id"]
    path = f"/api/mobile/cover/{bid}"
    identity = library.get("/api/mobile/identity").json()
    lib = identity["library"]
    assert "book-covers" in identity["capabilities"]
    assert library.get(path).json() == {"library": lib, "state": "missing"}
    payload = {"action": "upload", "image": base64.b64encode(image("green", "WEBP")).decode()}
    assert library.post(path, json={**payload, "library": "a" * 32}).status_code == 409
    with TestClient(library.app) as guest:
        assert guest.get(path).status_code == 401
        assert guest.get(f"/api/books/{bid}/cover").status_code == 401
        assert guest.post(path, json={**payload, "library": lib}, headers={"X-Requested-With": "NASReader"}).status_code == 401
    result = library.post(path, json={**payload, "library": lib}).raise_for_status().json()
    response = library.get(path).raise_for_status()
    assert response.headers["cache-control"] == "no-store"
    assert len(response.content) < 124 * 1024
    assert response.json() == result
    assert (result["library"], result["state"], result["source"]) == (lib, "ready", "upload")
    assert color(base64.b64decode(result["image"]))[1] > 110
    assert library.post(path, json={"action": "upload", "library": lib, "image": "not-base64!"}).status_code == 422
    assert library.get(path).json() == result
    library.post("/api/books/remove", json={"book_ids": [bid]}).raise_for_status()
    assert library.get(path).status_code == 404
    assert library.post(path, json={"action": "reset", "library": lib}).status_code == 404


def test_pdf_page_must_belong_to_book_and_uses_verified_original(library, monkeypatch):
    from app import covers

    pdf = io.BytesIO()
    pdf_writer = PdfWriter()
    for _ in range(2):
        pdf_writer.add_blank_page(220, 320)
    pdf_writer.write(pdf)
    original = pdf.getvalue()
    pages = []
    def renderer(source, page):
        assert source.parent == library.app.state.store.root / "uploads" and source.read_bytes() == original
        pages.append(page)
        return image("red" if page == 1 else "blue", "JPEG")
    monkeypatch.setattr(covers, "render_pdf_page", renderer)
    book = upload(library, "cover.pdf", original)
    other = upload(library, "other.txt", b"Other")
    version = book["versions"][0]
    original_path = Path(version["path"])
    derived_path = library.app.state.store.root / "derived" / "fake.pdf"
    derived_path.write_bytes(b"not the original")
    library.app.state.store.run("UPDATE versions SET derived=? WHERE id=?", (str(derived_path), version["id"]))
    assert not worker(library) and pages == [1]
    path = f"/api/books/{book['id']}/cover"
    selection = {"action": "page", "version": version["id"], "page": 2}
    assert library.post(f"/api/books/{other['id']}/cover", json=selection).status_code == 404
    for page in [True, 0, 3]:
        assert library.post(path, json={**selection, "page": page}).status_code == 422
    result = library.post(path, json=selection).raise_for_status().json()
    assert result["source"] == "page" and result["page"] == 2 and pages == [1, 2]
    original_path.write_bytes(b"replacement text")
    assert library.post(path, json=selection).status_code == 409
    assert pages == [1, 2]
    assert color(library.get(path).content)[2] > 240


@pytest.mark.skipif(not any(shutil.which(exe) for exe in ("gs", "gswin64c", "gswin32c")), reason="Ghostscript is required")
def test_ghostscript_renders_selected_original_page(tmp_path):
    from app.covers import render_pdf_page

    writer = PdfWriter()
    for r, b in ((1, 0), (0, 1)):
        page = writer.add_blank_page(220, 320)
        painted = DecodedStreamObject()
        painted.set_data(f"{r} 0 {b} rg 0 0 220 320 re f\n".encode())
        page.replace_contents(painted)
    pdf = tmp_path / "original.pdf"
    writer.write(pdf)
    assert color(render_pdf_page(pdf, 1))[0] > 240
    second = render_pdf_page(pdf, 2)
    assert color(second)[2] > 240
    with Image.open(io.BytesIO(second)) as rendered:
        assert rendered.size == (385, 560)


def test_backfill_waits_for_jobs_and_keeps_removed_books_unprocessed(library):
    from app.covers import backfill_one

    store, roots = library.app.state.store, library.app.state.roots
    book = upload(library, "privately retained.epub", epub("epub3"))
    store.run("DELETE FROM automatic_covers WHERE version_id=?", (book["versions"][0]["id"],))
    assert not backfill_one(store, roots), "the import's layout job gets priority"
    library.post("/api/books/remove", json={"book_ids": [book["id"]]}).raise_for_status()
    assert not worker(library)
    library.post("/api/books/restore", json={"book_ids": [book["id"]]}).raise_for_status()
    assert worker(library)


def test_manual_cover_survives_export_and_restore(library, tmp_path):
    from app.main import create_app

    book = upload(library, "edited.txt", b"This book has a manual cover")
    path = f"/api/books/{book['id']}/cover"
    library.post(path, json={"action": "upload", "image": base64.b64encode(image("red")).decode()}).raise_for_status()
    exported = library.get("/api/backup/download").raise_for_status().json()
    with TestClient(create_app(tmp_path / "restored", [], False), headers={"X-Requested-With": "NASReader"}) as other:
        code = (other.app.state.store.root / "setup-token.txt").read_text().strip()
        other.post("/api/auth/setup", json={"token": code, "password": "secure-cover-password"}).raise_for_status()
        other.post("/api/restore", json=exported).raise_for_status()
        assert other.get(path).raise_for_status().content == library.get(path).content


def test_automatic_cover_survives_upgrade_and_backup_without_original(library, tmp_path):
    from app.main import create_app
    from app.storage import Store

    book = upload(library, "saved-cover.epub", epub("epub3"))
    cover = f"/api/books/{book['id']}/cover"
    original = library.get(cover).raise_for_status()
    store = library.app.state.store
    Path(book["versions"][0]["path"]).unlink()
    Store(store.root)
    assert library.get(cover).raise_for_status().content == original.content
    snapshot = library.get("/api/backup/download").raise_for_status().json()
    assert len(snapshot["tables"]["automatic_covers"]) == 1
    with TestClient(create_app(tmp_path / "restored-auto", [], False), headers={"X-Requested-With": "NASReader"}) as other:
        token = (other.app.state.store.root / "setup-token.txt").read_text().strip()
        other.post("/api/auth/setup", json={"token": token, "password": "secure-cover-password"}).raise_for_status()
        other.post("/api/restore", json=snapshot).raise_for_status()
        restored = other.get(cover).raise_for_status()
        assert restored.content == original.content and restored.headers["etag"] == original.headers["etag"]


def test_upgrade_requeues_old_deferred_pdf_without_touching_ready_cover(library, monkeypatch):
    import time
    from app import covers
    from app.storage import Store

    ready = upload(library, "known.epub", epub("epub3"))
    writer = PdfWriter()
    writer.add_blank_page(220, 320)
    pdf = io.BytesIO()
    writer.write(pdf)
    monkeypatch.setattr(covers, "render_pdf_page", lambda path, page: image("blue", "JPEG"))
    book = upload(library, "recover.pdf", pdf.getvalue())
    store = library.app.state.store
    store.run("UPDATE automatic_covers SET jpeg=NULL,revision=NULL,retry_after=? WHERE version_id=?",
              (int(time.time()) + 21600, book["versions"][0]["id"]))
    store.run("PRAGMA user_version=1")
    assert library.get(f"/api/books/{book['id']}").json()["cover"] == {"state": "missing"}
    Store(store.root)
    assert library.get(f"/api/books/{book['id']}").json()["cover"] == {"state": "pending"}
    assert library.get(f"/api/books/{ready['id']}").json()["cover"] == ready["cover"]
    assert worker(library)
    assert color(library.get(f"/api/books/{book['id']}/cover").raise_for_status().content)[2] > 240


def test_scan_reuses_pending_scope_and_reports_per_file_outcomes(library, monkeypatch):
    from app import library as files
    from app.worker import process_one

    root = library.app.state.roots[0]
    root.mkdir(exist_ok=True)
    (root / "existing.txt").write_text("Already indexed", encoding="utf-8")
    (root / "new.txt").write_text("New text", encoding="utf-8")
    (root / "unreadable.txt").write_text("Could disappear", encoding="utf-8")
    upload(library, "same.txt", b"Already indexed")
    original = files.sha
    def sha(path):
        if Path(path).name == "unreadable.txt":
            raise PermissionError("test file went away")
        return original(path)
    monkeypatch.setattr(files, "sha", sha)
    directory = library.post("/api/directories", json={"path": str(root)}).raise_for_status().json()
    payload = {"type": "scan", "directory_id": directory["id"]}
    first = library.post("/api/jobs", json=payload).raise_for_status().json()
    duplicate = library.post("/api/jobs", json=payload).raise_for_status().json()
    assert first["id"] == duplicate["id"] and duplicate["reused"]
    assert process_one(library.app.state.store, library.app.state.roots)
    job = library.get("/api/jobs/center").raise_for_status().json()["latest_scan"]
    assert (job["status"], job["progress"], job["total"]) == ("done", 3, 3)
    assert {k:job["result"][k] for k in ("added", "unchanged", "failed", "phase")} == {
        "added": 1, "unchanged": 1, "failed": 1, "phase": "finished"}
    assert job["result"]["issues"][0]["file"] == "unreadable.txt"


def test_cover_recovery_only_extracts_missing_books(library, monkeypatch):
    from app import covers
    from app.worker import process_one

    def make_pdf(width):
        output = io.BytesIO()
        writer = PdfWriter()
        writer.add_blank_page(width, 320)
        writer.write(output)
        return output.getvalue()

    monkeypatch.setattr(covers, "render_pdf_page", lambda source, page: image("blue", "JPEG"))
    ready = upload(library, "saved.pdf", make_pdf(220))
    missing = upload(library, "missing.pdf", make_pdf(230))
    chosen = upload(library, "manual.pdf", make_pdf(240))
    library.post(f"/api/books/{chosen['id']}/cover", json={
        "action": "upload", "image": base64.b64encode(image("red")).decode(),
    }).raise_for_status()
    store = library.app.state.store
    for book in (missing, chosen):
        store.run("UPDATE automatic_covers SET jpeg=NULL,revision=NULL,retry_after=9999999999 WHERE version_id=?",
                  (book["versions"][0]["id"],))
    while process_one(store, library.app.state.roots):
        pass
    filenames = []
    def render(source, page):
        filenames.append(str(source))
        return image("green", "JPEG")
    monkeypatch.setattr(covers, "render_pdf_page", render)
    before = len(store.rows("SELECT id FROM jobs WHERE type='layout'"))
    first = library.post("/api/jobs", json={"type": "covers"}).raise_for_status().json()
    assert library.post("/api/jobs", json={"type": "covers"}).json() == {"id":first["id"], "reused":True}
    assert process_one(store, library.app.state.roots)
    assert filenames == [missing["versions"][0]["path"]]
    task = library.get("/api/jobs/center").raise_for_status().json()["latest_cover"]
    assert (task["status"], task["progress"], task["total"], task["result"]["added"]) == ("done", 1, 1, 1)
    assert len(store.rows("SELECT id FROM jobs WHERE type='layout'")) == before
    assert library.get(f"/api/books/{ready['id']}").json()["cover"] == ready["cover"]
    assert library.get(f"/api/books/{chosen['id']}").json()["cover"]["source"] == "upload"
