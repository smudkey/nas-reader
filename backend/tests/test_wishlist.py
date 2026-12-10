import base64
import hashlib
import zipfile
from io import BytesIO

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def library(tmp_path):
    from app.main import create_app

    books = tmp_path / "books"
    books.mkdir()
    app = create_app(tmp_path / "data", [books], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as http:
        token = (app.state.store.root / "setup-token.txt").read_text().strip()
        http.post("/api/auth/setup", json={"token": token, "password": "wish-test-password"}).raise_for_status()
        yield http, books


def wish(http, title, **fields):
    return http.post("/api/wishlist", json={"title": title, **fields}).raise_for_status().json()


def entries(http):
    return http.get("/api/wishlist").raise_for_status().json()["wishes"]


def upload(http, title, payload=b"Sample text should be in the library"):
    return http.post("/api/upload", files={"file": (title, payload)}).raise_for_status().json()


def test_upload_matches_complete_title_and_keeps_archive_separate(library):
    http, _ = library
    requested = wish(http, "《长期投资》")
    assert requested["fulfilled_at"] is None
    upload(http, "长期投资：案例版.txt", b"Another book")
    assert entries(http)[0]["fulfilled_at"] is None
    book = upload(http, "长期投资.txt")
    archived, = entries(http)
    assert archived["id"] == requested["id"] and archived["fulfilled_at"]
    assert archived["book_id"] == book["id"] and book["status"] == "to_read"
    assert http.get("/api/books").json()["wish_pending"] == 0
    assert http.post("/api/wishlist", json={"title": "长期投资"}).status_code == 409
    assert http.post("/api/books/remove", json={"book_ids": [book["id"]]}).is_success
    archived, = entries(http)
    assert archived["fulfilled_at"] and not archived["book_visible"]
    assert http.get("/api/backup").json()["tables"]["wishlist"][0]["book_id"] == book["id"]


def test_isbn_wish_matches_epub_embedded_edition_and_not_title(library):
    http, _ = library
    wish(http, "思考练习", isbn="0-374-53355-5")
    upload(http, "思考练习.txt")
    assert entries(http)[0]["fulfilled_at"] is None
    raw = BytesIO()
    with zipfile.ZipFile(raw, "w") as archive:
        archive.writestr("META-INF/container.xml", '<container><rootfiles><rootfile full-path="package.opf"/></rootfiles></container>')
        archive.writestr("package.opf", """<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Other title of the same edition</dc:title><dc:identifier>urn:isbn:9780374533557</dc:identifier>
            </metadata><manifest><item id="c" href="page.htm"/></manifest><spine><itemref idref="c"/></spine></package>""")
        archive.writestr("page.htm", "<h1>A sample book</h1><p>Test body</p>")
    book = upload(http, "translation.epub", raw.getvalue())
    assert book["isbn"] == "9780374533557"
    assert entries(http)[0]["book_id"] == book["id"]


def test_scan_leaves_ambiguous_titles_pending_until_author_is_known(library):
    from app.worker import process_one

    http, folder = library
    first = wish(http, "复利")
    for sub in ("a", "b"):
        (folder / sub).mkdir()
        (folder / sub / "复利.txt").write_text(sub, encoding="utf-8")
    directory = http.post("/api/directories", json={"path": str(folder)}).raise_for_status().json()
    assert http.post("/api/jobs", json={"type": "scan", "directory_id": directory["id"]}).is_success
    assert process_one(http.app.state.store, [folder])
    assert entries(http)[0]["fulfilled_at"] is None
    book = http.get("/api/books").json()["books"][0]
    corrected = http.patch(f"/api/wishlist/{first['id']}", json={"title": "复利", "author": "指定作者"}).raise_for_status().json()
    assert corrected["fulfilled_at"] is None
    assert http.patch(f"/api/books/{book['id']}", json={"author": "指定作者"}).is_success
    assert entries(http)[0]["book_id"] == book["id"]


def test_phone_sync_matches_original_filename(library):
    http, _ = library
    wish(http, "手机同步样书")
    library_id = http.get("/api/mobile/identity").json()["library"]
    data = b"Phone upload fixture"
    common = {"library": library_id, "digest": hashlib.sha256(data).hexdigest(),
              "filename": "手机同步样书.txt", "size": len(data)}
    for action, extra in [("start", {}), ("chunk", {"offset": 0, "data": base64.b64encode(data).decode()}), ("finish", {})]:
        result = http.post("/api/mobile/import", json={**common, "action": action, **extra}).raise_for_status().json()
    assert result["outcome"] == "added"
    assert entries(http)[0]["book_id"] == result["book"]


def test_removed_book_does_not_match_until_restored(library):
    http, _ = library
    book = upload(http, "回归书库.txt")
    assert http.post("/api/books/remove", json={"book_ids": [book["id"]]}).is_success
    wish(http, "回归书库")
    assert entries(http)[0]["fulfilled_at"] is None
    assert http.post("/api/books/restore", json={"book_ids": [book["id"]]}).is_success
    assert entries(http)[0]["book_id"] == book["id"]
