"""The daily circle: plan, the baker's ticks, closing the day, the week."""
from datetime import timedelta

from sqlalchemy import select

from app.core.config import today_local
from app.models import AuthUser
from tests.test_real_workflows import account, import_request, listing, workspace  # noqa: F401


def bakery(workspace, name="owner", days=40):  # noqa: F811
    """Sales for `days` days that end the day before yesterday; today and yesterday are still open."""
    client, _ = workspace
    _, headers = account(workspace, name)
    rows = ["date,product,sold,produced,remaining"]
    for back in range(days + 1, 1, -1):
        day = today_local() - timedelta(days=back)
        rows += [f"{day},Круассан,{40 + day.weekday()},{43 + day.weekday()},3", f"{day},Самса,{20 + back % 3},25,{5 - back % 3}"]
    done = import_request(client, headers, "\n".join(rows).encode(), {"column_mapping": {
        "date": "date", "product": "product", "sold": "sold", "produced": "produced", "remaining": "remaining"}}, commit=True)
    assert done.status_code in (200, 201), done.text
    state = client.get("/api/analysis/state", headers=headers).json()
    return client, headers, state["locations"][0]["id"], {p["name"]: p["id"] for p in state["products"]}


def close(client, headers, place, day, items):
    return client.post("/api/analysis/day", headers=headers, json={"date": str(day), "location_id": place, "items": items})


def test_evening_totals_are_saved_together_and_can_be_corrected(workspace):  # noqa: F811
    client, headers, place, ids = bakery(workspace)
    today = today_local()
    line = {"product_id": ids["Круассан"], "sold": 41, "produced": 41, "remaining": 0}
    other = {"product_id": ids["Самса"], "sold": 22, "produced": 25, "remaining": 3}
    saved = close(client, headers, place, today, [line, other])
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert (body["sold"], body["remaining"], body["sold_out"]) == (63, 3, ["Круассан"])
    assert body["knowledge"] == {"days": 41, "next_step": 98, "streak": 1}
    # The same evening again changes nothing; a corrected number replaces the old one.
    assert close(client, headers, place, today, [line, other]).status_code == 200
    assert close(client, headers, place, today, [{**line, "sold": 39, "remaining": 2}]).status_code == 200
    day = client.get(f"/api/analysis/day?location_id={place}&date={today}", headers=headers).json()
    croissant = next(item for item in day["items"] if item["product_id"] == ids["Круассан"])
    assert croissant["recorded"] == {"sold": 39, "produced": 41, "remaining": 2} and croissant["editable"]


def test_imported_days_stay_as_in_the_file(workspace):  # noqa: F811
    client, headers, place, ids = bakery(workspace)
    day = today_local() - timedelta(days=5)
    shown = client.get(f"/api/analysis/day?location_id={place}&date={day}", headers=headers).json()["items"]
    assert not any(item["editable"] for item in shown)
    assert close(client, headers, place, day, [{"product_id": ids["Самса"], "sold": 1}]).status_code == 409
    assert close(client, headers, place, today_local() + timedelta(days=1), [{"product_id": ids["Самса"], "sold": 1}]).status_code == 422
    twice = [{"product_id": ids["Самса"], "sold": 1}] * 2
    assert close(client, headers, place, today_local(), twice).status_code == 422


def test_plan_correction_and_ticks_do_not_change_the_forecast(workspace):  # noqa: F811
    client, headers, place, ids = bakery(workspace)
    run = client.post("/api/analysis/runs", headers=headers, json={}).json()
    tomorrow = run["target_date"]
    base = {"date": tomorrow, "product_id": ids["Круассан"], "location_id": place}
    assert client.put("/api/analysis/plans", headers=headers, json={**base, "quantity": 60}).json()["done"] is False
    ticked = client.put("/api/analysis/plans", headers=headers, json={**base, "done": True}).json()
    assert (ticked["quantity"], ticked["done"]) == (60, True)
    assert len(client.get("/api/analysis/plans", headers=headers).json()) == 1
    planned = client.get(f"/api/analysis/day?location_id={place}&date={tomorrow}", headers=headers).json()["items"]
    croissant = next(item for item in planned if item["product_id"] == ids["Круассан"])
    advice = next(item for item in run["items"] if item["product_id"] == ids["Круассан"])["daily"][0]
    assert croissant["planned"] == 60 and croissant["demand"] == advice["demand"]
    assert client.get("/api/analysis/state", headers=headers).json()["latest"]["items"] == run["items"]
    back = client.put("/api/analysis/plans", headers=headers, json={**base, "quantity": None}).json()
    assert back["quantity"] is None and back["done"] is True
    far = {**base, "date": str(today_local() + timedelta(days=60)), "quantity": 1}
    assert client.put("/api/analysis/plans", headers=headers, json=far).status_code == 422


def test_week_compares_the_forecast_with_yesterday_on_the_same_days(workspace):  # noqa: F811
    client, headers, place, ids = bakery(workspace)
    empty = client.get(f"/api/analysis/week?location_id={place}", headers=headers).json()
    assert empty["accuracy"]["ai_percent"] is None and empty["sold"] > 0
    run = client.post("/api/analysis/runs", headers=headers, json={}).json()
    week = client.get(f"/api/analysis/week?location_id={place}", headers=headers).json()
    # Nothing was planned before these days, so the check on the untouched last seven days is used and named so.
    assert week["accuracy"]["planned_points"] == 0 and week["accuracy"]["tested_points"] == 14
    points = [point for item in run["items"] for point in item["metrics"]["points"]]
    expected = sum(abs(p["actual"] - p["predicted"]) for p in points) / sum(p["actual"] for p in points) * 100
    assert week["accuracy"]["ai_percent"] == round(expected, 1)
    assert week["closed_days"] == 7 and len(week["days"]) == 7
    assert week["sold"] == sum(p["actual"] for p in points)
    assert week["leftovers"]["remaining"] == sum(line["remaining"] for line in week["products"])


def test_days_of_another_bakery_are_closed(workspace):  # noqa: F811
    client, _, place, ids = bakery(workspace)
    _, stranger = account(workspace, "stranger")
    assert client.get(f"/api/analysis/week?location_id={place}", headers=stranger).status_code == 404
    assert client.get(f"/api/analysis/day?location_id={place}&date={today_local()}", headers=stranger).status_code == 404
    assert close(client, stranger, place, today_local(), [{"product_id": ids["Самса"], "sold": 1}]).status_code == 404
    body = {"date": str(today_local()), "product_id": ids["Самса"], "location_id": place, "quantity": 5}
    assert client.put("/api/analysis/plans", headers=stranger, json=body).status_code == 404
    assert client.get("/api/analysis/week", headers=stranger, params={"location_id": 0}).status_code == 422


def test_offers_in_save_do_not_repeat_products_in_the_plan(workspace):  # noqa: F811
    client, factory = workspace
    _, headers, place, ids = bakery(workspace)
    with factory() as db:
        for user in db.scalars(select(AuthUser)):
            user.role = "business"
        db.commit()
    assert listing(workspace, headers, name="Самса", unit="порция").status_code == 201
    state = client.get("/api/analysis/state", headers=headers).json()
    assert [product["name"] for product in state["products"]] == ["Круассан", "Самса"]
    assert len(client.get(f"/api/analysis/day?location_id={place}&date={today_local()}", headers=headers).json()["items"]) == 2
    assert len(client.post("/api/analysis/runs", headers=headers, json={}).json()["items"]) == 2
