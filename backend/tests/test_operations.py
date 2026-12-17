"""Error journal, database copy, visitor address behind a proxy, honest password recovery."""
import io
import json
import zipfile

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import test_auth_hardening
from test_auth_hardening import ADMIN, signup

from app.core.config import get_settings
from app.db import session as db_session
from app.db.session import Base
from app.main import app
from app.models import AuthUser, Bakery, ErrorEvent, SurplusListing
from app.services import backup, errors
from app.services.errors import record_error

access_client = test_auth_hardening.access_client


@pytest.fixture
def journal(monkeypatch, access_client):
    client, factory = access_client
    monkeypatch.setattr(db_session, "SessionLocal", factory)
    monkeypatch.setattr(errors, "record_error", record_error)
    return client, factory


def test_unexpected_error_is_recorded_once_without_details(journal, monkeypatch):
    client, factory = journal

    def explode(*args):
        raise RuntimeError("secret owner@example.com")

    monkeypatch.setattr("app.api.market.rescued_food", explode)
    for _ in range(3):
        response = client.get("/api/market/rescued", headers={"Origin": "http://localhost:3000"})
        assert response.status_code == 500 and "secret" not in response.text
        assert response.headers["access-control-allow-origin"] == "http://localhost:3000"  # the page can show the message
    rows = client.get("/api/admin/errors", headers=ADMIN).json()["errors"]
    assert [(row["kind"], row["place"], row["times"]) for row in rows] == [("RuntimeError", "GET /api/market/rescued", 3)]
    assert "secret" not in json.dumps(rows)


def test_browser_errors_accept_only_a_name_and_a_page(journal):
    client, factory = journal
    assert client.post("/api/client-errors", json={"name": "TypeError", "page": "/forecast"}).status_code == 202
    for body in ({"name": "a b@c.kz", "page": "/"}, {"name": "TypeError", "page": "/reset-password?token=abc"}, {"name": "TypeError", "page": "/", "text": "x"}):
        assert client.post("/api/client-errors", json=body).status_code == 422
    with factory() as db:
        assert db.scalar(select(func.count(ErrorEvent.id))) == 1


def test_visitors_behind_the_hosting_proxy_have_separate_limits(access_client, monkeypatch):
    client, _ = access_client
    settings = get_settings()
    monkeypatch.setattr(settings, "login_max_attempts", 2)

    def attempt(number, **headers):
        return client.post("/api/auth/login", json={"email": f"n{number}@example.com", "password": "wrong-password"}, headers=headers).status_code

    monkeypatch.setattr(settings, "client_ip_header", "CF-Connecting-IP")
    assert [attempt(n, **{"CF-Connecting-IP": "203.0.113.7"}) for n in range(3)] == [401, 401, 429]
    assert attempt(4, **{"CF-Connecting-IP": "203.0.113.8"}) == 401
    # Garbage falls back to the direct connection instead of opening a new bucket every time.
    assert [attempt(n, **{"CF-Connecting-IP": f"junk-{n}"}) for n in range(5, 8)] == [401, 401, 429]
    monkeypatch.setattr(settings, "client_ip_header", "")
    assert attempt(9, **{"CF-Connecting-IP": "203.0.113.9"}) == 429


def test_password_recovery_does_not_promise_email_without_smtp(access_client, monkeypatch):
    client, _ = access_client
    signup(client)
    settings = get_settings()
    monkeypatch.setattr(settings, "smtp_host", "")
    assert client.get("/api/auth/options").json()["email_delivery"] is False
    assert "не отправляются" in client.post("/api/auth/forgot", json={"email": "owner@example.com"}).json()["message"]
    sent = []
    monkeypatch.setattr("app.services.mailer.smtplib.SMTP", lambda *args, **kwargs: sent.append(args) or (_ for _ in ()).throw(OSError()))
    monkeypatch.setattr(settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(settings, "smtp_port", 2525)
    assert "отправили на email" in client.post("/api/auth/forgot", json={"email": "owner@example.com"}).json()["message"]
    assert sent == [("smtp.example.com", 2525)]


def test_setup_never_returns_values(access_client, monkeypatch):
    client, _ = access_client
    monkeypatch.setattr(get_settings(), "smtp_host", "smtp.private.example")
    assert client.get("/api/admin/setup").status_code == 401
    body = client.get("/api/admin/setup", headers=ADMIN)
    assert body.json()["email"] is True and "smtp.private" not in body.text


def test_database_copy_restores_every_row(client, database):
    source = database.kw["bind"]
    with database() as db:
        listing = db.scalar(select(SurplusListing))
        listing.photo, listing.photo_mime = b"\x00\xffphoto", "image/jpeg"
        db.commit()
    content = backup.save(source)
    target = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(target)
    rows = backup.restore(target, content)
    with source.connect() as old, target.connect() as new:
        for table in backup.tables():
            query = select(table).order_by(*table.primary_key.columns)
            assert old.execute(query).all() == new.execute(query).all(), table.name
    assert rows["surplus_listings"] > 0
    with pytest.raises(ValueError, match="не пустая"):
        backup.restore(target, content)
    with sessionmaker(target)() as db:
        assert db.scalar(select(func.count(Bakery.id))) == rows["bakeries"]


def test_database_copy_is_for_the_operator_and_leaves_sessions_out(access_client):
    client, factory = access_client
    owner = signup(client)
    assert client.get("/api/admin/backup").status_code == 401
    response = client.get("/api/admin/backup", headers=ADMIN)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert "auth_users.jsonl" in archive.namelist() and "auth_sessions.jsonl" not in archive.namelist()
        assert all(owner["token"].encode() not in archive.read(name) for name in archive.namelist())
    with factory() as db:
        assert db.scalar(select(func.count(AuthUser.id))) == 1


def test_app_still_starts():
    with TestClient(app) as client:
        assert client.get("/api/health/live").status_code == 200
