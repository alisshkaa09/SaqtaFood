from sqlalchemy import select, update

from app.models import ApplicationSettings, AuthUser, Order, OrderItem
from app.services.marketplace import rescued_food


def collected_order(client, pickup_code, quantity):
    listing = client.get("/api/listings").json()[0]
    payload = {"customer_phone": "+77000000000", "consent": True, "customer_name": "Тест", "items": [{"listing_id": listing["id"], "quantity": quantity}]}
    order = client.post("/api/orders", json=payload).json()
    assert client.post(f"/api/orders/{order['id']}/collect", json={"pickup_code": pickup_code(order["id"])}).status_code == 200
    return order["id"]


def make_real(session):
    session.execute(update(ApplicationSettings).values(workspace_mode="real"))
    session.execute(update(Order).values(is_test_data=False))


def test_synthetic_orders_never_reach_the_public_counter(client, pickup_code):
    collected_order(client, pickup_code, 2)
    body = client.get("/api/market/rescued")
    assert body.status_code == 200
    assert body.json() == {"items": 0, "orders": 0, "weight_kg": None, "since": None}


def test_counts_only_collected_real_orders(client, database, pickup_code):
    with database() as session:
        make_real(session)
        session.flush()
        before = rescued_food(session)["items"]
        session.rollback()
    picked = collected_order(client, pickup_code, 2)
    listing = client.get("/api/listings").json()[0]
    client.post("/api/orders", json={"customer_phone": "+77000000000", "consent": True, "customer_name": "Тест", "items": [{"listing_id": listing["id"], "quantity": 1}]})
    with database() as session:
        make_real(session)
        session.execute(update(OrderItem).where(OrderItem.order_id == picked).values(weight_grams=250))
        session.flush()
        result = rescued_food(session)
        assert result["items"] == before + 2  # the reserved order is not food someone took home yet
        assert result["since"] is not None


def test_showcase_accounts_are_excluded(client, database, pickup_code):
    picked = collected_order(client, pickup_code, 2)
    with database() as session:
        make_real(session)
        bakery = session.scalar(select(Order.bakery_id).where(Order.id == picked))
        session.add(AuthUser(bakery_id=bakery, email="bakery-abc@demo.saqta.test", password_hash="x", role="business"))
        session.flush()
        assert rescued_food(session) == {"items": 0, "orders": 0, "weight_kg": None, "since": None}


def test_weight_is_shown_only_when_every_item_has_one(client, database, pickup_code):
    picked = collected_order(client, pickup_code, 2)
    with database() as session:
        make_real(session)
        session.execute(update(OrderItem).values(weight_grams=250))
        session.flush()
        assert rescued_food(session)["weight_kg"] > 0
        session.execute(update(OrderItem).where(OrderItem.order_id == picked).values(weight_grams=0))
        session.flush()
        assert rescued_food(session)["weight_kg"] is None
