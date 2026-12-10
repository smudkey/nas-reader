import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def library(tmp_path):
    from app.main import create_app

    app = create_app(tmp_path, [], False)
    with TestClient(app, headers={"X-Requested-With": "NASReader"}) as http:
        token = (tmp_path / "setup-token.txt").read_text().strip()
        http.post("/api/auth/setup", json={"token": token, "password": "metadata-fixture-password"}).raise_for_status()
        book = http.post("/api/upload", files={"file": ("sample.txt", b"Sample text")}).raise_for_status().json()
        yield http, "/api/books/" + book["id"]


def test_manually_edit_metadata_and_validate_isbn(library):
    http, book = library
    fields = {"author": "自己填写的作者", "isbn": "978-0-374-53355-7", "series": "研究手册", "description": "自己填写的简介"}
    saved = http.patch(book, json=fields).raise_for_status().json()
    assert saved["isbn"] == "9780374533557"
    assert all(saved[key] == fields[key] for key in ("author", "series", "description"))
    assert http.patch(book, json={"isbn": "9780374533558"}).status_code == 400
    assert http.get(book).json()["isbn"] == "9780374533557"


def test_old_backup_with_missing_new_columns_is_accepted(library):
    http, _ = library
    backup = http.get("/api/backup").raise_for_status().json()
    for row in backup["tables"]["books"]:
        for field in ("isbn", "series", "description"):
            del row[field]
    assert http.post("/api/restore", json=backup).raise_for_status().json()["ok"]


def test_online_lookup_is_retired_and_legacy_requests_cannot_overwrite_fields(library):
    http, book = library
    http.patch(book, json={"author": "自己填写的作者"}).raise_for_status()
    assert http.post("/api/metadata/search", json={"kind": "isbn", "query": "invalid"}).status_code in (404, 405)
    assert "catalog-metadata" not in http.get("/api/mobile/identity").raise_for_status().json()["capabilities"]
    assert http.patch(book, json={"fill_missing": True, "author": "旧版候选作者"}).status_code == 400
    assert http.get(book).json()["author"] == "自己填写的作者"
