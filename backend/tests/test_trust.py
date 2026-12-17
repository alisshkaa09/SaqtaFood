import io
import json

from PIL import Image
import pytest
from sqlalchemy import select

import test_real_workflows
from test_pickup_codes import make_order
from test_real_workflows import account, reservation

from app.core.config import get_settings, now_utc
from app.core.rate_limit import limiter
from app.models import AuthUser, Order, OrderItem, SaveComplaint, SaveReview, SurplusListing
from datetime import timedelta

workspace = test_real_workflows.workspace
ADMIN = {"Authorization": "Bearer test-operator-token"}


@pytest.fixture(autouse=True)
def operator(monkeypatch):
    monkeypatch.setattr(get_settings(), "admin_token", "test-operator-token")


def picture(size=(3000, 2000)):
    output = io.BytesIO()
    Image.new("RGB", size, "#b0702a").save(output, format="JPEG")
    return output.getvalue()


def collected(workspace):
    owner, seller, buyer, offer, order = make_order(workspace)
    client, _ = workspace
    assert client.post(f"/api/market/orders/{order['id']}/collect", headers=seller, json={"pickup_code": order["pickup_code"]}).status_code == 200
    return owner, seller, buyer, offer, order


def complain(client, headers, order_id, kind="expired", photos=1, text="На этикетке вчерашняя дата"):
    files = [("photos", (f"{n}.jpg", picture(), "image/jpeg")) for n in range(photos)]
    return client.post(f"/api/market/orders/{order_id}/complaint", headers=headers, data={"kind": kind, "text": text}, files=files or None)


def mine(client, headers, order_id):
    return next(row for row in client.get("/api/market/orders", headers=headers).json() if row["id"] == order_id)


def test_review_needs_a_collected_order_and_is_published_without_a_name(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    url = f"/api/market/orders/{order['id']}/review"
    assert client.post(url, headers=buyer, json={"rating": 5}).status_code == 409  # not picked up yet
    client.post(f"/api/market/orders/{order['id']}/collect", headers=seller, json={"pickup_code": order["pickup_code"]})
    assert mine(client, buyer, order["id"])["can_review"] is True
    assert client.post(url, headers=seller, json={"rating": 5}).status_code == 404  # a seller cannot praise itself
    for rating in (0, 6, "5"):
        assert client.post(url, headers=buyer, json={"rating": rating}).status_code == 422
    sent = client.post(url, headers=buyer, json={"rating": 4, "text": "Свежий хлеб"})
    assert sent.status_code == 201
    assert client.post(url, headers=buyer, json={"rating": 1}).status_code == 409
    reply = f"/api/market/reviews/{sent.json()['id']}/reply"
    assert client.post(reply, headers=buyer, json={"text": "Спасибо!"}).status_code == 404
    assert client.post(reply, headers=seller, json={"text": "Спасибо!"}).status_code == 200
    assert client.post(reply, headers=seller, json={"text": "Ещё раз"}).status_code == 409
    public = client.get(f"/api/market/sellers/{owner['organization']['id']}/reviews").json()
    assert public["reviews"] == 1 and public["rating"] is None  # one opinion is not a rating
    assert public["items"][0]["products"] == ["Fresh bread"] and public["items"][0]["reply"] == "Спасибо!"
    assert "Test recipient" not in json.dumps(public) and "+7700" not in json.dumps(public)
    assert client.post(f"/api/admin/reviews/{sent.json()['id']}/hide", headers=ADMIN, json={"reason": "личные данные"}).status_code == 200
    assert client.get(f"/api/market/sellers/{owner['organization']['id']}/reviews").json()["reviews"] == 0


def test_rating_appears_from_three_reviews(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = collected(workspace)
    seller_id = owner["organization"]["id"]
    others = [account(workspace, name)[0]["user"]["id"] for name in ("second", "third")]

    def reviews(buyer_id, ratings):
        with factory() as db:
            for rating in ratings:
                copy = Order(bakery_id=seller_id, buyer_id=buyer_id, customer_name="x", status="cancelled", total_kzt=0)
                db.add(copy)
                db.flush()
                db.add(SaveReview(order_id=copy.id, bakery_id=seller_id, buyer_id=buyer_id, rating=rating))
            db.commit()
    with factory() as db:
        first = db.get(Order, order["id"]).buyer_id
    # One buyer with many reviews is still one voice.
    reviews(first, [5, 5, 5, 5])
    assert client.get(f"/api/market/sellers/{seller_id}/reviews").json()["rating"] is None
    reviews(others[0], [4])
    reviews(others[1], [4])
    assert client.get(f"/api/market/sellers/{seller_id}/reviews").json()["rating"] == 4.3
    assert client.get(f"/api/market/listings/{offer['id']}").json()["seller"]["rating"] == 4.3


def test_dangerous_complaint_needs_a_photo_and_stops_the_offer(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = collected(workspace)
    # The seller rewrites the offer after the sale: the complaint must keep what the buyer saw.
    assert client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json={"description": "Переписано"}).status_code == 200
    assert complain(client, buyer, order["id"], photos=0).status_code == 422
    assert complain(client, buyer, order["id"], photos=5).status_code == 422
    assert complain(client, seller, order["id"]).status_code == 404
    assert complain(client, buyer, order["id"], kind="not_given").status_code == 409
    sent = complain(client, buyer, order["id"], photos=2)
    assert sent.status_code == 201, sent.text
    facts = sent.json()["facts"]
    assert facts["pickup_code_confirmed"] and facts["declared_at_booking"] and facts["declared"]["description"] == "Pickup today"
    assert facts["declared"]["expires_at"] and facts["collected_at"]
    assert complain(client, buyer, order["id"]).status_code == 409
    stopped = client.get("/api/market/my-listings", headers=seller).json()[0]
    assert stopped["status"] == "inactive" and stopped["available_quantity"] == 0
    assert client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json={"status": "active"}).status_code == 409
    # Photos: buyer, seller and operator only; stored small and without metadata.
    photo = sent.json()["photos"][0]
    assert client.get(f"/api/market/complaint-photos/{photo}").status_code == 401
    _, stranger = account(workspace, "stranger")
    assert client.get(f"/api/market/complaint-photos/{photo}", headers=stranger).status_code == 404
    assert client.get(f"/api/market/complaint-photos/{photo}", headers=seller).headers["cache-control"] == "private, no-store"
    with Image.open(io.BytesIO(client.get(f"/api/admin/complaint-photos/{photo}", headers=ADMIN).content)) as image:
        assert max(image.size) == 1600 and not image.getexif()
    reply = f"/api/market/complaints/{sent.json()['id']}/reply"
    assert client.post(reply, headers=buyer, json={"text": "ответ"}).status_code == 404
    assert client.post(reply, headers=seller, json={"text": "Проверили партию, дата верная"}).status_code == 200
    decision = f"/api/admin/complaints/{sent.json()['id']}/decision"
    assert client.post(decision, headers=ADMIN, json={"status": "rejected", "note": "мало"}).status_code == 422
    assert client.post(decision, headers=ADMIN, json={"status": "rejected", "note": "На фото другая продукция"}).status_code == 200
    assert mine(client, buyer, order["id"])["complaint"]["note"] == "На фото другая продукция"
    assert client.get(f"/api/market/listings/{offer['id']}").status_code == 200
    assert client.patch(f"/api/market/listings/{offer['id']}", headers=seller, json={"status": "active"}).status_code == 200
    assert client.get(f"/api/market/listings/{offer['id']}").json()["seller"]["confirmed_complaints"] == 0


def test_confirmed_complaint_is_public_and_can_stop_the_seller(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = collected(workspace)
    waiting = reservation(client, buyer, offer["id"], quantity=1).json()
    number = complain(client, buyer, order["id"]).json()["id"]
    listed = client.get("/api/admin/complaints", headers=ADMIN).json()["complaints"][0]
    assert listed["id"] == number and listed["buyer_history"] == {"confirmed": 0, "rejected": 0}
    decided = client.post(f"/api/admin/complaints/{number}/decision", headers=ADMIN,
                          json={"status": "confirmed", "note": "Дата на этикетке раньше указанной", "suspend_seller": True})
    assert decided.status_code == 200, decided.text
    public = client.get(f"/api/market/sellers/{owner['organization']['id']}/reviews").json()
    assert public["confirmed_complaints"] == 1
    assert client.get("/api/market/listings").json() == []
    assert mine(client, buyer, waiting["id"])["status"] == "cancelled"
    assert client.get("/api/market/my-listings", headers=seller).status_code == 403
    with factory() as db:
        row = db.get(SurplusListing, offer["id"])
        assert (row.available_quantity, row.reserved_quantity, row.collected_quantity) == (0, 0, 2)


def test_order_that_was_not_handed_over(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    assert mine(client, buyer, order["id"])["complaint_kinds"] == ["not_given"]
    sent = complain(client, buyer, order["id"], kind="not_given", photos=0, text="Пекарня была закрыта")
    assert sent.status_code == 201 and sent.json()["facts"]["pickup_code_confirmed"] is False
    assert client.get(f"/api/market/listings/{offer['id']}").json()["status"] == "active"  # nothing dangerous


def test_cancelled_before_the_window_gives_no_complaint_and_old_orders_close(workspace):
    client, factory = workspace
    owner, seller, buyer, offer, order = make_order(workspace)
    with factory() as db:
        later = now_utc() + timedelta(minutes=30)
        db.get(SurplusListing, offer["id"]).pickup_start = later
        line = db.scalar(select(OrderItem).where(OrderItem.order_id == order["id"]))
        line.declared = {**line.declared, "pickup_start": later.isoformat()}
        db.commit()
    client.post(f"/api/market/orders/{order['id']}/cancel", headers=buyer)
    assert mine(client, buyer, order["id"])["complaint_kinds"] == []
    second = collected_again(workspace, seller, buyer)
    with factory() as db:
        db.get(Order, second).collected_at = now_utc() - timedelta(hours=73)
        db.commit()
    assert mine(client, buyer, second)["complaint_kinds"] == [] and mine(client, buyer, second)["can_review"] is True
    assert complain(client, buyer, second).status_code == 409
    with factory() as db:
        assert db.scalar(select(SaveComplaint.id)) is None


def collected_again(workspace, seller, buyer):
    client, _ = workspace
    offer = test_real_workflows.listing(workspace, seller).json()
    order = reservation(client, buyer, offer["id"]).json()
    client.post(f"/api/market/orders/{order['id']}/collect", headers=seller, json={"pickup_code": order["pickup_code"]})
    return order["id"]


def test_market_opens_with_enough_real_partners(workspace, monkeypatch):
    client, factory = workspace
    monkeypatch.setattr(get_settings(), "save_min_partners", 1)
    assert client.get("/api/market/status").json() == {"open": False, "partners_needed": 1}
    owner, _ = account(workspace, "seller", "business", True)
    with factory() as db:
        db.get(AuthUser, owner["user"]["id"]).email = "bakery@demo.saqta.test"
        db.commit()
    assert client.get("/api/market/status").json()["open"] is False  # the presentation bakery is not a partner
    limiter.reset()
    account(workspace, "real", "business", True)
    assert client.get("/api/market/status").json()["open"] is True
