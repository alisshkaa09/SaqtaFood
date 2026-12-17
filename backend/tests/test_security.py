"""Attacks on the real workspace. Each test is something a stranger, a buyer or a dishonest seller could try."""
from datetime import timedelta
import io
import logging
import re
import tracemalloc
import zipfile

from PIL import Image
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

import test_real_workflows
from test_pickup_codes import make_order
from test_real_workflows import account, listing, reservation
from test_trust import ADMIN, collected, complain, mine

from app.core.config import get_settings, now_utc
from app.core.guard import TOO_LARGE, Traffic, body_limit, plain_form
from app.core.heavy import Queue
from app.core.rate_limit import RateLimiter, limiter
from app.main import app
from app.models import AuthSession, BillingInvoice, ErrorEvent, Order, OrderItem, SaveComplaint, SurplusListing
from app.services import errors, mailer
from app.services.billing import verify_signature
from app.services.errors import record_error

workspace = test_real_workflows.workspace
PASSWORD = "test-password-long"


def test_every_private_address_needs_a_session(workspace):
    client, _ = workspace
    public = {"/api/auth/", "/api/health", "/api/market/", "/api/billing/plans", "/api/billing/tiptop/", "/api/client-errors", "/api/economics", "/api/admin", "/api/places/map"}
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        if any(path.startswith(prefix) for prefix in public) and path not in {"/api/auth/me", "/api/auth/logout", "/api/auth/change-password"}:
            continue
        for method in methods:
            response = client.request(method, re.sub(r"\{[a-z_]+\}", "1", path.replace("{kind}", "sales")), headers={"Authorization": "Bearer guess"})
            # 422: the address refuses the empty body before it looks at anything.
            assert response.status_code in {401, 422}, (method, path, response.status_code)
            checked += 1
    assert checked > 35


def test_a_neighbour_cannot_touch_another_bakery(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    _, stranger = account(workspace, "stranger", "business", True)
    location = client.get("/api/locations", headers=seller).json()[0]["id"]
    product, today = offer["product_id"], "2026-01-01"
    attacks = [
        ("patch", f"/api/products/{product}", {"name": "чужое"}),
        ("patch", f"/api/market/listings/{offer['id']}", {"description": "чужое"}),
        ("patch", f"/api/listings/{offer['id']}", {"description": "чужое"}),
        ("post", f"/api/orders/{order['id']}/cancel", None),
        ("post", f"/api/market/orders/{order['id']}/cancel", None),
        ("post", f"/api/market/orders/{order['id']}/collect", {"pickup_code": order["pickup_code"]}),
        ("post", f"/api/market/orders/{order['id']}/review", {"rating": 1}),
        ("post", "/api/analysis/observations", {"product_id": product, "location_id": location, "date": today, "sold": 1}),
        ("post", "/api/analysis/day", {"date": today, "location_id": location, "items": [{"product_id": product, "sold": 1}]}),
        ("get", f"/api/analysis/week?location_id={location}", None),
        ("get", f"/api/analysis/day?location_id={location}&date={today}", None),
        ("get", f"/api/history?product_id={product}&location_id={location}", None),
        ("get", f"/api/inventory?location_id={location}", None),
        ("get", f"/api/export?location_id={location}", None),
    ]
    for method, path, body in attacks:
        response = client.request(method, path, headers=stranger, json=body)
        assert response.status_code in {404, 422}, (path, response.status_code, response.text)
    assert client.get("/api/market/orders", headers=stranger).json() == []
    with factory() as db:
        assert db.get(Order, order["id"]).status == "reserved"
        assert db.get(SurplusListing, offer["id"]).description == "Pickup today"


def test_a_seller_cannot_buy_from_itself_and_praise_itself(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    body = {"customer_name": "Я сам", "customer_phone": "+77001234567", "consent": True, "items": [{"listing_id": offer["id"], "quantity": 1}]}
    assert reservation(client, seller, offer["id"]).status_code == 409
    # An order inside the own organization is allowed, but gives neither a review nor a place in the public counter.
    own = client.post("/api/orders", headers=seller, json=body).json()
    own_id, code = own["id"], own["pickup_code"]
    assert client.post(f"/api/market/orders/{own_id}/collect", headers=seller, json={"pickup_code": code}).status_code == 200
    assert client.post(f"/api/market/orders/{own_id}/review", headers=seller, json={"rating": 5}).status_code == 404
    assert client.get("/api/market/rescued").json()["items"] == 0


def test_counter_still_counts_real_buyers(workspace):
    client, _ = workspace
    collected(workspace)
    assert client.get("/api/market/rescued").json()["orders"] == 1


def test_one_buyer_cannot_empty_the_shop_window(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", True)
    _, buyer = account(workspace, "buyer")
    offer = listing(workspace, seller, quantity=50).json()

    def book(number):
        return client.post("/api/market/orders", headers=buyer, json={
            "listing_id": offer["id"], "quantity": 1, "customer_name": "Покупатель", "customer_phone": "+77001234567", "consent": True, "idempotency_key": f"attack-{number}"})

    answers = [book(number) for number in range(6)]
    assert [answer.status_code for answer in answers] == [201] * 5 + [409]
    assert book(0).json()["id"] == answers[0].json()["id"]  # a repeated click is not a new order
    assert client.post(f"/api/market/orders/{answers[0].json()['id']}/cancel", headers=buyer).status_code == 200
    assert book(7).status_code == 201


def test_huge_bodies_are_refused_before_they_fill_the_memory(workspace):
    client, _ = workspace
    big = b'{"email":"' + b"a" * 1_100_000 + b'"}'
    refused = client.post("/api/auth/login", content=big, headers={"content-type": "application/json", "origin": "http://localhost:3000"})
    assert refused.status_code == 413 and refused.json()["detail"] == TOO_LARGE
    assert refused.headers["access-control-allow-origin"] == "http://localhost:3000"
    # No declared length: the bytes are counted on the way in.
    chunks = (big[start:start + 65536] for start in range(0, len(big), 65536))
    assert client.post("/api/auth/login", content=chunks, headers={"content-type": "application/json"}).status_code in {400, 413}
    assert body_limit("/api/market/orders/5/complaint") > 40_000_000 > body_limit("/api/market/listings/5/photo") > body_limit("/api/imports/inspect") > body_limit("/api/products")


def test_a_flood_from_one_address_is_stopped(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(get_settings(), "requests_per_minute", 10)
    now = [1000.0]
    monkeypatch.setattr("app.core.guard.traffic", Traffic(clock=lambda: now[0]))
    assert [client.get("/api/market/listings").status_code for _ in range(12)] == [200] * 10 + [429] * 2
    assert client.get("/api/health/live").status_code == 200
    with TestClient(app, client=("192.0.2.9", 50000)) as neighbour:
        assert neighbour.get("/api/market/listings").status_code == 200
    now[0] += 60
    assert client.get("/api/market/listings").status_code == 200


def test_answers_carry_safe_headers(workspace):
    client, _ = workspace
    _, headers = account(workspace)
    answer = client.get("/api/auth/me", headers=headers)
    assert answer.headers["cache-control"] == "no-store" and answer.headers["x-content-type-options"] == "nosniff"
    assert answer.headers["x-frame-options"] == "DENY" and "max-age" in answer.headers["strict-transport-security"]


def test_right_passwords_do_not_use_up_the_attempts(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(get_settings(), "login_max_attempts", 2)
    account(workspace)
    right, wrong = {"email": "owner@example.test", "password": PASSWORD}, {"email": "owner@example.test", "password": "wrong-password"}
    assert [client.post("/api/auth/login", json=right).status_code for _ in range(5)] == [200] * 5
    # Signing in as oneself between the guesses does not open new attempts.
    assert [client.post("/api/auth/login", json=body).status_code for body in (wrong, right, wrong, right)] == [401, 200, 401, 429]


def test_one_ipv6_customer_is_one_visitor(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(get_settings(), "login_max_attempts", 2)
    monkeypatch.setattr(get_settings(), "client_ip_header", "CF-Connecting-IP")
    codes = [client.post("/api/auth/login", json={"email": f"n{n}@example.com", "password": "wrong-password"},
                         headers={"CF-Connecting-IP": f"2001:db8:1:2::{n + 1}"}).status_code for n in range(3)]
    assert codes == [401, 401, 429]


def test_refund_of_an_unknown_visitor_changes_nothing():
    limiter = RateLimiter()
    limiter.refund("login", "nobody")
    assert limiter._buckets == {}


@pytest.mark.parametrize("password", ["1234567890", "aaaaaaaaaaaa", "Qwerty12345", "guessable.name", "guessable.name@example.test"])
def test_guessable_passwords_are_refused(workspace, password):
    client, _ = workspace
    body = {"email": "guessable.name@example.test", "password": password, "bakery_name": "Нан", "address": "Улица", "consent": True}
    refused = client.post("/api/auth/register", json=body)
    assert refused.status_code == 422 and "легко угадать" in refused.json()["detail"]
    _, headers = account(workspace)
    assert client.post("/api/auth/change-password", headers=headers, json={"current_password": PASSWORD, "password": "1234567890"}).status_code == 422


def test_password_links_do_not_reach_the_log_of_a_public_server(workspace, monkeypatch, caplog):
    monkeypatch.setattr(get_settings(), "smtp_host", "")
    caplog.set_level(logging.WARNING)
    monkeypatch.setattr(get_settings(), "public_url", "https://saqtafood.example")
    mailer.send_email("a@example.test", "Новый пароль", "https://saqtafood.example/reset-password?token=very-secret-value")
    assert "very-secret-value" not in caplog.text and "token=***" in caplog.text


def test_payment_notice_with_a_broken_signature_is_refused(workspace, monkeypatch):
    client, factory = workspace
    monkeypatch.setattr(get_settings(), "tiptop_api_secret", "payment-secret")
    for signature in (b"\xff\xfe", b"", b"AAAA"):
        answer = client.post("/api/billing/tiptop/pay", content=b"InvoiceId=SF-2026-00001", headers={b"content-hmac": signature})
        assert answer.status_code == 401
    with factory() as db:
        assert db.scalar(select(BillingInvoice.id)) is None
    monkeypatch.setattr(get_settings(), "tiptop_api_secret", "")
    assert not verify_signature(b"", {"content-hmac": "anything"})


def test_only_ordinary_pictures_are_decoded(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", True)
    offer = listing(workspace, seller).json()
    output = io.BytesIO()
    Image.new("RGB", (40, 40)).save(output, format="TIFF")
    for content in (output.getvalue(), b"8BPS" + b"\0" * 200, b"<svg onload=alert(1)>", b""):
        answer = client.post(f"/api/market/listings/{offer['id']}/photo", headers=seller, files={"file": ("a.jpg", content, "image/jpeg")})
        assert answer.status_code == 422


def test_a_short_admin_token_is_not_accepted(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(get_settings(), "admin_token", "12345")
    answer = client.get("/api/admin/pending", headers={"Authorization": "Bearer 12345"})
    assert answer.status_code == 503


def test_the_team_hears_about_a_new_name_of_a_checked_bakery(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.setattr(get_settings(), "operator_email", "team@example.test")
    mailer.OUTBOX.clear()
    _, seller = account(workspace, "seller", "business", True)
    _, buyer = account(workspace, "buyer")
    client.patch("/api/settings", headers=buyer, json={"bakery_name": "Просто имя"})
    client.patch("/api/settings", headers=seller, json={"safety_buffer_percent": 12})
    assert not mailer.OUTBOX
    client.patch("/api/settings", headers=seller, json={"bakery_name": "Чужая известная пекарня"})
    assert "Чужая известная пекарня" in mailer.OUTBOX[-1]["text"]


# ------------------------------------------------------------------ files
def workbook(sheet: str) -> bytes:
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as file:
        file.writestr("[Content_Types].xml", "<Types/>")
        file.writestr("xl/workbook.xml", "<workbook/>")
        file.writestr("xl/worksheets/sheet1.xml", sheet)
    return output.getvalue()


@pytest.mark.parametrize("content, name", [
    (workbook("<worksheet>" + " " * 40_000_000 + "</worksheet>"), "bomb.xlsx"),
    (workbook("<worksheet><sheetData><row>" + "<c/>" * 400_000 + "</row></sheetData></worksheet>"), "cells.xlsx"),
    (workbook('<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet>&a;</worksheet>'), "entity.xlsx"),
    (("date,product,sold\n" + ";,\t|" * 400 + "\n").encode(), "sniff.csv"),
    (("date,product,sold\n2026-01-01," + "я" * 5000 + ",1\n").encode(), "long.csv"),
], ids=["bomb", "cells", "entity", "separators", "long-cell"])
def test_a_small_file_cannot_stop_the_server(workspace, content, name):
    client, _ = workspace
    _, headers = account(workspace, "bakery", "business", True)
    tracemalloc.start()
    try:
        answer = client.post("/api/imports/inspect", headers=headers, files={"file": (name, content)})
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert answer.status_code in {413, 422}, answer.text[:200]
    assert peak < 60_000_000


def test_a_form_in_a_strange_alphabet_is_refused_unread(workspace):
    client, _ = workspace
    body = b'--x\r\nContent-Disposition: form-data; name="a"\r\n\r\n' + b"a" * 1000 + b"\r\n--x--\r\n"
    for charset in ("punycode", "utf-7", "idna", "utf-8; charset=punycode", "utf-8; charset*=utf-8''punycode"):
        answer = client.post("/api/auth/login", content=body, headers={"content-type": f"multipart/form-data; boundary=x; charset={charset}"})
        assert answer.status_code == 415, charset
    assert plain_form("multipart/form-data; boundary=x") and plain_form('multipart/form-data; charset="UTF-8"; boundary=x') and plain_form("application/json; charset=utf-8")


def test_files_are_not_received_from_strangers(workspace):
    client, _ = workspace
    for path in ("/api/market/orders/1/complaint", "/api/market/listings/1/photo", "/api/imports/inspect"):
        for headers in ({}, {"Authorization": "Bearer guess"}):
            # The body stops after one part: nobody waits for the rest.
            def parts():
                yield b"x" * 1000
                raise AssertionError("the body of a stranger was read")
            assert client.post(path, content=parts(), headers={**headers, "content-type": "multipart/form-data; boundary=x"}).status_code == 401


def test_pictures_that_do_not_fit_in_memory_are_refused(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", True)
    offer = listing(workspace, seller).json()

    def send(size, **options):
        output = io.BytesIO()
        Image.new("RGB", size, "#b0702a").save(output, **options)
        return client.post(f"/api/market/listings/{offer['id']}/photo", headers=seller, files={"file": ("a.jpg", output.getvalue())}).status_code

    assert send((800, 14_000), format="PNG") == 422
    assert send((5000, 5000), format="PNG") == 422
    assert send((5000, 5000), format="JPEG", progressive=True) == 422
    assert send((8000, 6000), format="JPEG") == 200  # an ordinary 48 megapixel phone


def test_long_calculations_wait_in_a_queue():
    queue = Queue(running=1, per_owner=1, wait=0.05)
    with queue.place("a"):
        with pytest.raises(Exception) as same:
            with queue.place("a"):
                pass
        with pytest.raises(Exception) as other:
            with queue.place("b"):
                pass
    assert (same.value.status_code, other.value.status_code) == (429, 503)
    with queue.place("a"), pytest.raises(ZeroDivisionError):
        1 / 0
    assert queue._owners == {}


# ------------------------------------------------------------------ Save
def test_a_buyer_is_not_a_public_organization(workspace):
    client, _ = workspace
    buyer, _ = account(workspace, "buyer")
    assert client.get(f"/api/market/sellers/{buyer['organization']['id']}/reviews").status_code == 404


def test_one_booking_cannot_take_everything_and_keys_do_not_hide_orders(workspace):
    client, factory = workspace
    _, buyer = account(workspace, "buyer")
    sellers = [account(workspace, f"seller{n}", "business", True)[1] for n in range(2)]
    offers = [listing(workspace, headers, quantity=100).json() for headers in sellers]
    assert reservation(client, buyer, offers[0]["id"], quantity=21).status_code == 422
    # The same keys at another seller are new orders, not repeated clicks.
    keys = [f"attack-{n}" for n in range(3)]
    codes = [reservation(client, buyer, offer["id"], quantity=1, idempotency_key=key).status_code for offer in offers for key in keys]
    assert codes == [201] * 5 + [409]


def test_the_price_and_allergens_on_the_screen_are_the_ones_booked(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", True)
    _, buyer = account(workspace, "buyer")
    offer = listing(workspace, seller, allergens=["gluten"]).json()
    seen = {"seen_price_kzt": offer["discounted_price_kzt"], "seen_allergens": offer["allergens"]}
    client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json={"allergens": ["gluten", "nuts"]})
    assert reservation(client, buyer, offer["id"], **seen).status_code == 409
    client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json={"allergens": ["gluten"], "discounted_price_kzt": 900})
    assert reservation(client, buyer, offer["id"], **seen).status_code == 409
    assert reservation(client, buyer, offer["id"], **{**seen, "seen_price_kzt": 900}).status_code == 201


def test_offers_of_a_stopped_seller_disappear(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    with factory() as db:
        db.get(test_real_workflows.AuthUser, owner["user"]["id"]).role = "consumer"
        db.commit()
    assert client.get("/api/market/listings").json() == []
    assert client.get(f"/api/market/listings/{offer['id']}").status_code == 404
    assert reservation(client, buyer, offer["id"]).status_code == 404
    assert client.get("/api/orders", headers=seller).json() == []  # no names of buyers any more


def test_food_under_a_dangerous_complaint_cannot_come_back_as_a_new_offer(workspace):
    client, _ = workspace
    _, seller, buyer, offer, order = collected(workspace)
    assert complain(client, buyer, order["id"]).status_code == 201
    assert listing(workspace, seller).status_code == 409
    assert listing(workspace, seller, name="FRESH  BREAD").status_code == 409
    assert listing(workspace, seller, name="Another cake").status_code == 201


def test_a_closed_window_does_not_save_the_offer_from_a_stop(workspace, monkeypatch):
    monkeypatch.setattr(get_settings(), "admin_token", ADMIN["Authorization"][7:])
    client, factory = workspace
    _, seller, buyer, offer, order = collected(workspace)
    with factory() as db:
        db.get(SurplusListing, offer["id"]).pickup_deadline = now_utc() - timedelta(seconds=1)
        db.commit()
    assert complain(client, buyer, order["id"]).status_code == 201
    with factory() as db:
        assert db.get(SurplusListing, offer["id"]).status == "inactive"
        number = db.scalar(select(SaveComplaint.id))
    decided = client.post(f"/api/admin/complaints/{number}/decision", headers=ADMIN,
                          json={"status": "confirmed", "note": "Дата раньше указанной", "suspend_seller": True})
    assert decided.status_code == 200, decided.text


def test_moving_the_window_does_not_take_the_complaint_away(workspace):
    client, factory = workspace
    _, seller, buyer, offer, order = make_order(workspace)
    later = {"pickup_start": (now_utc() + timedelta(minutes=50)).isoformat(), "pickup_deadline": (now_utc() + timedelta(minutes=110)).isoformat()}
    assert client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json=later).status_code == 200
    assert mine(client, buyer, order["id"])["complaint_kinds"] == ["not_given"]
    with factory() as db:
        assert db.scalar(select(OrderItem.declared))["product"] == "Fresh bread"


def test_a_seller_cannot_bury_the_window(workspace, monkeypatch):
    monkeypatch.setattr("app.services.marketplace.MAX_ACTIVE_OFFERS", 2)
    _, seller = account(workspace, "seller", "business", True)
    assert [listing(workspace, seller, name=f"Bread {n}").status_code for n in range(3)] == [201, 201, 409]


# ------------------------------------------------------------------ sign-in, letters, journal
def test_a_stranger_cannot_lock_the_owner_out(workspace, monkeypatch):
    client, _ = workspace
    account(workspace)
    right = {"email": "owner@example.test", "password": PASSWORD}
    with TestClient(app, client=("198.51.100.7", 50000)) as home:
        assert home.post("/api/auth/login", json=right).status_code == 200
        monkeypatch.setattr(get_settings(), "login_max_attempts", 1)
        for number in range(6):
            with TestClient(app, client=(f"192.0.2.{number + 1}", 50000)) as stranger:
                stranger.post("/api/auth/login", json={**right, "password": "wrong-password"})
        with TestClient(app, client=("192.0.2.99", 50000)) as stranger:
            assert stranger.post("/api/auth/login", json={**right, "password": "wrong-password"}).status_code == 429
        assert home.post("/api/auth/login", json=right).status_code == 200


def test_old_password_links_and_sessions_stop_working(workspace):
    client, factory = workspace
    _, headers = account(workspace)
    mailer.OUTBOX.clear()
    client.post("/api/auth/forgot", json={"email": "owner@example.test"})
    link = re.search(r"token=(\S+)", mailer.OUTBOX[-1]["text"]).group(1)
    other = {"Authorization": "Bearer " + client.post("/api/auth/login", json={"email": "owner@example.test", "password": PASSWORD}).json()["token"]}
    assert client.post("/api/auth/change-password", headers=headers, json={"current_password": PASSWORD, "password": "another-long-secret"}).status_code == 200
    assert client.post("/api/auth/reset", json={"token": link, "password": "thief-long-secret"}).status_code == 400
    assert client.get("/api/auth/me", headers=other).status_code == 401
    assert client.get("/api/auth/me", headers=headers).status_code == 200


def test_sessions_of_one_person_do_not_pile_up(workspace, monkeypatch):
    client, factory = workspace
    monkeypatch.setattr("app.services.auth.MAX_SESSIONS", 3)
    account(workspace)
    for _ in range(6):
        client.post("/api/auth/login", json={"email": "owner@example.test", "password": PASSWORD})
    with factory() as db:
        assert db.scalar(select(func.count(AuthSession.id))) == 3


def test_a_stranger_cannot_take_a_demo_address(workspace):
    client, _ = workspace
    body = {"email": "me@demo.saqta.test", "password": PASSWORD, "bakery_name": "Нан", "address": "Улица", "consent": True}
    assert client.post("/api/auth/register", json=body).status_code == 422


def test_names_are_one_visible_line(workspace):
    client, _ = workspace
    _, headers = account(workspace)
    name = client.patch("/api/settings", headers=headers, json={"bakery_name": "Нан\r\nBcc: all@example.test\u202e \x1b[31m"})
    assert name.status_code == 200
    assert client.get("/api/auth/me", headers=headers).json()["organization"]["name"] == "Нан Bcc: all@example.test [31m"
    # A letter that cannot be built is not an error of the page.
    assert mailer.send_email("a@example.test\r\nBcc: b@example.test", "Тема", "Текст") is False


def test_reports_of_browsers_do_not_push_out_errors_of_the_server(workspace, monkeypatch):
    _, factory = workspace
    monkeypatch.setattr("app.db.session.SessionLocal", factory)
    monkeypatch.setattr(errors, "KEEP", {"server": 2, "browser": 2})
    assert record_error("server", "KeyError", "GET /api/products")
    for number in range(5):
        record_error("browser", f"Fake{number}", "/")
    with factory() as db:
        kinds = list(db.scalars(select(ErrorEvent.source)))
    assert sorted(kinds) == ["browser", "browser", "server"]


def test_a_full_table_of_visitors_does_not_close_the_door(monkeypatch):
    table = RateLimiter()
    monkeypatch.setattr(get_settings(), "rate_limit_max_keys", 5)
    for number in range(50):
        table.check("login", f"stranger-{number}", limit=1, window=60)
    assert len(table._buckets) == 5


def test_names_do_not_change_all_day(workspace):
    client, _ = workspace
    limiter.reset()
    _, seller = account(workspace, "seller", "business", True)
    codes = [client.patch("/api/settings", headers=seller, json={"bakery_name": f"Имя {n}"}).status_code for n in range(6)]
    assert codes == [200] * 5 + [429]
