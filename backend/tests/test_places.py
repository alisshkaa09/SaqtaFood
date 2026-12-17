"""Nobody may put a bakery on the map at an address where it is not."""
import io

import pytest

import test_real_workflows
from test_real_workflows import account, listing
from test_trust import ADMIN, picture

from app.core.config import get_settings
from app.models import AuthUser, BakeryLocation, LocationCheck
from app.services.places import distance_m

workspace = test_real_workflows.workspace
BAITEREK = (51.12829, 71.43054)


@pytest.fixture(autouse=True)
def operator(monkeypatch):
    monkeypatch.setattr(get_settings(), "admin_token", "test-operator-token")


def place(client, headers):
    return client.get("/api/places", headers=headers).json()["places"][0]


def send(client, headers, location_id, *, device=BAITEREK, photo=True, **changes):
    data = {"address": "пр. Нуржол, 14", "city": "Астана", "lat": BAITEREK[0], "lng": BAITEREK[1], "device_lat": device[0], "device_lng": device[1], "accuracy": 25, **changes}
    return client.post(f"/api/places/{location_id}/check", headers=headers, data=data, files={"photo": ("sign.jpg", io.BytesIO(picture()), "image/jpeg")} if photo else {"x": ("x.txt", b"x")})


def decide(client, check_id, status="approved", note=""):
    return client.post(f"/api/admin/places/{check_id}/decision", headers=ADMIN, json={"status": status, "note": note})


def on_map(client):
    return client.get("/api/places/map").json()["places"]


def publish(client, headers, location_id):
    from test_real_workflows import now_utc, timedelta
    return client.post("/api/market/listings", headers=headers, json={
        "name": "Fresh bread", "category": "Bread", "unit": "pcs", "quantity": 5, "original_price": 1000, "price": 500, "location_id": location_id,
        "pickup_start": now_utc().isoformat(), "pickup_deadline": (now_utc() + timedelta(hours=1)).isoformat(), "expires_at": (now_utc() + timedelta(hours=2)).isoformat(),
        "stock_confirmed": True})


def test_distance():
    assert distance_m(*BAITEREK, *BAITEREK) == 0
    assert 4137 < distance_m(*BAITEREK, 51.1655, 71.4278) < 4147


def test_an_address_is_confirmed_at_the_counter_and_by_the_team(workspace):
    client, factory = workspace
    _, seller = account(workspace, "seller", "business", approve=True)
    first = place(client, seller)
    assert first["confirmed"] is False and first["check"] is None
    assert publish(client, seller, first["id"]).status_code == 409
    sent = send(client, seller, first["id"])
    assert sent.status_code == 201, sent.text
    assert sent.json()["check"]["status"] == "pending" and on_map(client) == []
    assert publish(client, seller, first["id"]).status_code == 409  # waiting is not confirmed
    assert send(client, seller, first["id"]).status_code == 409
    check = client.get("/api/admin/places", headers=ADMIN).json()["checks"][0]
    assert check["distance_m"] == 0 and check["accuracy_m"] == 25 and check["neighbours"] == [] and check["address"] == "пр. Нуржол, 14"
    assert client.get(f"/api/admin/place-photos/{check['id']}", headers=ADMIN).headers["content-type"] == "image/jpeg"
    assert decide(client, check["id"]).status_code == 200
    assert decide(client, check["id"]).status_code == 409
    assert publish(client, seller, first["id"]).status_code == 201
    assert on_map(client) == [{"id": first["id"], "business_name": "seller", "name": "Основная точка", "address": "пр. Нуржол, 14", "city": "Астана",
                               "lat": BAITEREK[0], "lng": BAITEREK[1], "offers": 1}]
    offer = client.get("/api/market/listings").json()[0]
    assert offer["address_confirmed"] is True and (offer["lat"], offer["lng"]) == BAITEREK
    # The picture was needed for the decision only.
    assert client.get(f"/api/admin/place-photos/{check['id']}", headers=ADMIN).status_code == 404


def test_the_point_must_be_where_the_phone_is(workspace):
    client, factory = workspace
    _, seller = account(workspace, "seller", "business", approve=True)
    location = place(client, seller)["id"]
    assert send(client, seller, location, device=(51.1655, 71.4278)).json()["detail"].startswith("Вы далеко")  # four kilometres away
    assert send(client, seller, location, accuracy=5000).json()["detail"].startswith("Телефон определил")  # a computer that knows only the city
    moscow = (55.7558, 37.6173)
    assert send(client, seller, location, device=moscow, lat=moscow[0], lng=moscow[1]).json()["detail"] == "Поставьте точку на карте Казахстана"
    for bad in ("nan", "inf", "91", ""):
        assert send(client, seller, location, lat=bad).status_code == 422
    assert send(client, seller, location, photo=False).status_code == 422
    assert send(client, seller, location, address="Укажите адрес точки").json()["detail"] == "Укажите улицу и номер дома"
    with factory() as db:
        assert db.query(LocationCheck).count() == 0


def test_a_new_address_waits_while_the_old_one_stays(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", approve=True)
    location = place(client, seller)["id"]
    decide(client, send(client, seller, location).json()["check"]["id"])
    moved = {"address": "ул. Кенесары, 40", "lat": 51.1655, "lng": 71.4278, "device": (51.1655, 71.4278)}
    check = send(client, seller, location, **moved).json()["check"]["id"]
    assert on_map(client)[0]["address"] == "пр. Нуржол, 14"
    assert decide(client, check, "rejected").status_code == 422  # the bakery must learn why
    assert decide(client, check, "rejected", "На фото другая вывеска").status_code == 200
    state = place(client, seller)
    assert state["confirmed"] is True and state["check"]["note"] == "На фото другая вывеска" and on_map(client)[0]["address"] == "пр. Нуржол, 14"
    decide(client, send(client, seller, location, **moved).json()["check"]["id"])
    assert on_map(client)[0]["address"] == "ул. Кенесары, 40"


def test_only_the_owner_sends_and_only_the_team_decides(workspace):
    client, _ = workspace
    _, seller = account(workspace, "seller", "business", approve=True)
    _, rival = account(workspace, "rival", "business", approve=True)
    _, buyer = account(workspace, "buyer")
    location = place(client, seller)["id"]
    assert send(client, rival, location).status_code == 404
    assert send(client, buyer, location).status_code == 403
    assert client.get("/api/places").status_code == 401 and send(client, {}, location).status_code == 401
    check = send(client, seller, location).json()["check"]["id"]
    for headers in ({}, seller, rival):
        assert client.get("/api/admin/places", headers=headers).status_code == 401
        assert client.get(f"/api/admin/place-photos/{check}", headers=headers).status_code == 401
        assert client.post(f"/api/admin/places/{check}/decision", headers=headers, json={"status": "approved"}).status_code == 401
    decide(client, check)
    # Somebody else claims the same counter: the operator is told.
    send(client, rival, place(client, rival)["id"])
    assert client.get("/api/admin/places", headers=ADMIN).json()["checks"][0]["neighbours"] == ["seller"]


def test_the_map_shows_approved_sellers_only(workspace):
    client, factory = workspace
    owner, seller = account(workspace, "seller", "business")  # the application is not approved yet
    location = place(client, seller)["id"]
    decide(client, send(client, seller, location).json()["check"]["id"])
    assert on_map(client) == []
    with factory() as db:
        db.get(AuthUser, owner["user"]["id"]).role = "business"
        db.commit()
    assert len(on_map(client)) == 1


def test_a_stopped_seller_proves_the_address_again(workspace):
    from app.services.trust import suspend_seller
    client, factory = workspace
    owner, seller = account(workspace, "seller", "business", approve=True)
    assert listing(workspace, seller).status_code == 201
    with factory() as db:
        suspend_seller(db, owner["organization"]["id"], "Чужой адрес")
        db.commit()
        assert db.query(BakeryLocation).one().confirmed_at is None


def test_the_presentation_bakery_sells_but_is_not_on_the_map(workspace):
    client, factory = workspace
    owner, seller = account(workspace, "show", "business", approve=True)
    with factory() as db:
        db.get(AuthUser, owner["user"]["id"]).email = "show@demo.saqta.test"
        db.commit()
    assert publish(client, seller, place(client, seller)["id"]).status_code == 201
    assert on_map(client) == []
