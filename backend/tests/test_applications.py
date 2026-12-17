import test_auth_hardening
from test_auth_hardening import ADMIN, signup

from app.core.config import aware, now_utc
from app.models import AuthUser, OrganizationApplication, Subscription
from app.services.mailer import OUTBOX

access_client = test_auth_hardening.access_client

FORM = {"role": "business", "legal_form": "too", "legal_name": "ТОО «Тест»", "tax_id": "971240001315", "contact_name": "Айгуль",
        "customer_phone": "+7 701 123 45 67", "link": "2gis.kz/astana", "consent": True, "rules_accepted": True}


def headers(owner):
    return {"Authorization": "Bearer " + owner["token"]}


def apply(client, owner, **changes):
    return client.post("/api/application", headers=headers(owner), json={**FORM, **changes})


def test_application_is_checked_approved_and_the_number_is_masked(access_client):
    client, factory = access_client
    owner = signup(client)
    assert client.get("/api/application", headers=headers(owner)).json() == {"application": None}
    sent = apply(client, owner)
    assert sent.status_code == 201, sent.text
    assert sent.json()["application"]["status"] == "pending" and sent.json()["application"]["tax_id"] == "********1315"
    assert sent.json()["application"]["link"] == "https://2gis.kz/astana"
    assert apply(client, owner).status_code == 409  # one at a time
    pending = client.get("/api/admin/pending", headers=ADMIN).json()["users"]
    assert pending[0]["application"]["tax_id"] == "971240001315"
    url = f"/api/admin/applications/{pending[0]['application']['id']}/decision"
    assert client.post(url, json={"status": "approved"}).status_code == 401
    OUTBOX.clear()
    decided = client.post(url, headers=ADMIN, json={"status": "approved"})
    assert decided.status_code == 200 and decided.json()["role"] == "business"
    assert OUTBOX[-1]["to"] == "owner@example.com"
    assert client.post(url, headers=ADMIN, json={"status": "rejected", "note": "передумали"}).status_code == 409
    with factory() as db:
        assert db.query(OrganizationApplication).one().tax_id == "********1315"
    assert client.get("/api/auth/me", headers=headers(owner)).json()["user"]["role"] == "business"
    assert apply(client, owner).status_code == 409


def test_rejected_application_shows_the_reason_and_can_be_repeated(access_client):
    client, _ = access_client
    owner = signup(client)
    number = apply(client, owner).json()["application"]["id"]
    url = f"/api/admin/applications/{number}/decision"
    assert client.post(url, headers=ADMIN, json={"status": "rejected"}).status_code == 422  # a reason is required
    assert client.post(url, headers=ADMIN, json={"status": "rejected", "note": "БИН не найден в реестре"}).status_code == 200
    assert client.get("/api/admin/pending", headers=ADMIN).json()["users"] == []
    assert client.get("/api/application", headers=headers(owner)).json()["application"]["note"] == "БИН не найден в реестре"
    assert apply(client, owner, tax_id="940140000385").status_code == 201


def test_buyer_can_become_a_bakery_later_and_gets_one_trial(access_client):
    client, factory = access_client
    buyer = signup(client, "buyer", "consumer")
    assert apply(client, buyer).status_code == 201
    with factory() as db:
        subscription = db.query(Subscription).one()
        assert subscription.is_trial and subscription.status == "active"
        first_end = subscription.expires_at
        number = db.query(OrganizationApplication).one().id
    client.post(f"/api/admin/applications/{number}/decision", headers=ADMIN, json={"status": "rejected", "note": "Нет документов"})
    assert apply(client, buyer).status_code == 201
    with factory() as db:
        assert db.query(Subscription).one().expires_at == first_end


def test_wrong_data_is_refused(access_client):
    client, _ = access_client
    owner = signup(client)
    wrong_number = apply(client, owner, tax_id="971240001314")
    assert wrong_number.status_code == 422 and "БИН или ИИН" in wrong_number.json()["detail"]
    for changes in ({"consent": False}, {"rules_accepted": False}, {"customer_phone": "123"}, {"legal_form": "fund"}, {"role": "admin"}):
        assert apply(client, owner, **changes).status_code == 422
    assert client.post("/api/application", json=FORM).status_code == 401


def test_link_is_always_a_web_address(access_client):
    client, _ = access_client
    owner = signup(client)
    response = apply(client, owner, link="javascript:alert(document.domain)")
    assert response.status_code == 422 or response.json()["application"]["link"].startswith("https://")


def test_operator_extends_a_trial_but_not_a_paid_plan(access_client):
    client, factory = access_client
    owner = signup(client)
    before = client.get("/api/subscription", headers=headers(owner)).json()["expires_at"]
    body = {"email": owner["user"]["email"], "days": 30}
    assert client.post("/api/admin/extend-access", json=body).status_code == 401
    extended = client.post("/api/admin/extend-access", headers=ADMIN, json=body)
    assert extended.status_code == 200 and extended.json()["access_until"] > before
    organization = client.get("/api/admin/organizations", headers=ADMIN).json()["organizations"][0]
    assert organization["email"] == owner["user"]["email"] and organization["sales_days"] == 0 and organization["is_trial"]
    with factory() as db:
        db.query(Subscription).one().is_trial = False
        db.commit()
    assert client.post("/api/admin/extend-access", headers=ADMIN, json=body).status_code == 409


def test_operator_reset_link_works_once_and_password_can_be_changed(access_client):
    client, factory = access_client
    owner = signup(client)
    link = client.post("/api/admin/reset-link", headers=ADMIN, json={"email": owner["user"]["email"]}).json()["link"]
    token = link.split("token=")[1]
    assert client.post("/api/auth/reset", json={"token": token, "password": "second-password-1"}).status_code == 200
    assert client.post("/api/auth/reset", json={"token": token, "password": "third-password-12"}).status_code == 400
    login = {"email": owner["user"]["email"], "password": "second-password-1"}
    here, elsewhere = headers(client.post("/api/auth/login", json=login).json()), headers(client.post("/api/auth/login", json=login).json())
    wrong = client.post("/api/auth/change-password", headers=here, json={"current_password": "nope", "password": "fourth-password-1"})
    assert wrong.status_code == 422
    assert client.post("/api/auth/change-password", headers=here, json={"current_password": "second-password-1", "password": "fourth-password-1"}).status_code == 200
    assert client.get("/api/auth/me", headers=here).status_code == 200 and client.get("/api/auth/me", headers=elsewhere).status_code == 401
    with factory() as db:
        assert aware(db.query(AuthUser).one().updated_at) <= now_utc()
