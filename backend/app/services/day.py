"""One bakery day: the plan for the morning, the totals in the evening and the weekly comparison.

The forecast is never changed here. A forecast for a day always comes from a run made before that day
(runs start from the next day), so comparing it with the facts is honest.
"""
from datetime import date, timedelta
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.config import today_local
from app.db.session import require_row
from app.models import ApplicationSettings, Bakery, BakeryLocation, BakePlan, ForecastObservation, ForecastRun, ImportBatch, Product, SalesRecord, SurplusListing
from app.services.inventory import sales_history_rows, validate_date
from app.services.profile import profile_json

MANUAL = "Daily entry"
# The shortest histories the model selection needs: choosing a method and the ridge regression.
KNOWLEDGE_STEPS = (3, 28, 98)
RUNS_TO_SCAN = 40


def analysis_runs(db):
    """Newest first, read one by one: a report of a large bakery is heavy."""
    ids = db.scalars(select(ForecastRun.id).where(ForecastRun.request_json.like('%"workflow": "analysis"%'))
                     .order_by(ForecastRun.id.desc()).limit(RUNS_TO_SCAN))
    for run_id in list(ids):
        yield json.loads(db.get(ForecastRun, run_id).result_json)


def planned_points(db, location_id: int, start: date, end: date) -> dict:
    """(product, ISO day) -> the latest forecast made before that day."""
    points, first, last = {}, start.isoformat(), end.isoformat()
    for report in analysis_runs(db):
        for item in report.get("items", []):
            if item["location_id"] != location_id:
                continue
            for point in item["daily"]:
                if first <= point["date"] <= last:
                    points.setdefault((item["product_id"], point["date"]), {**point, "status": item["status"]})
        # Older runs cannot reach this period any more.
        if report.get("target_date", "") <= (start - timedelta(days=14)).isoformat():
            break
    return points


def tested_points(db, location_id: int) -> dict:
    """Last seven days of the newest report: predicted by the chosen method from earlier sales only."""
    for report in analysis_runs(db):
        found = {(item["product_id"], point["date"]): point["predicted"]
                 for item in report.get("items", []) if item["location_id"] == location_id and item.get("metrics")
                 for point in item["metrics"]["points"]}
        if found:
            return found
    return {}


def planning_products(db):
    """Products the bakery plans. An offer in Save creates its own product card with no sales history:
    it is sold, not planned, so it would only repeat a name here."""
    planned = {row["name"].casefold() for row in (profile_json(db) or {}).get("products", [])}
    offered = set(db.scalars(select(SurplusListing.product_id)))
    known = set(db.scalars(select(ForecastObservation.product_id).distinct())) | set(
        db.scalars(select(SalesRecord.product_id).where(SalesRecord.source == "regular").distinct()))
    taken = {product.name.casefold() for product in db.scalars(select(Product).where(Product.id.in_(known)))}
    return [product for product in db.scalars(select(Product).where(Product.is_active.is_(True)).order_by(Product.name))
            if product.id in known or product.id not in offered
            or (product.name.casefold() in planned and product.name.casefold() not in taken)]


def decisions(db, start: date, location_id: int | None = None):
    query = select(BakePlan).where(BakePlan.date >= start).order_by(BakePlan.date)
    return [row for row in db.scalars(query) if location_id in (None, row.location_id)]


def decision_json(row: BakePlan):
    return {key: getattr(row, key) for key in ("date", "product_id", "location_id", "quantity", "done")}


def decide(db, payload):
    require_row(db, Product, payload.product_id, "Товар")
    require_row(db, BakeryLocation, payload.location_id, "Точка")
    if not today_local() - timedelta(days=1) <= payload.date <= today_local() + timedelta(days=14):
        raise HTTPException(422, "План можно менять только на ближайшие 14 дней")
    same = (BakePlan.product_id == payload.product_id, BakePlan.location_id == payload.location_id, BakePlan.date == payload.date)
    changes = payload.model_dump(include={"quantity", "done"}, exclude_unset=True)
    for attempt in range(2):
        row = db.scalar(select(BakePlan).where(*same))
        if row is None:
            row = BakePlan(bakery_id=db.info["bakery_id"], product_id=payload.product_id, location_id=payload.location_id, date=payload.date, done=False)
            db.add(row)
        for key, value in changes.items():
            setattr(row, key, bool(value) if key == "done" else value)
        try:
            db.commit()
            return decision_json(row)
        except IntegrityError:
            # The owner and the baker pressed at the same moment: the second one updates the new row.
            db.rollback()
            if attempt:
                raise


def observed_day(db, location_id: int, day: date):
    return {row.product_id: row for row in db.scalars(select(ForecastObservation).where(
        ForecastObservation.location_id == location_id, ForecastObservation.date == day))}


def manual_batches(db, rows):
    ids = {row.batch_id for row in rows}
    return set(db.scalars(select(ImportBatch.id).where(ImportBatch.id.in_(ids), ImportBatch.source_label == MANUAL))) if ids else set()


def day_json(db, day: date, location_id: int):
    require_row(db, BakeryLocation, location_id, "Точка")
    points = planned_points(db, location_id, day, day)
    chosen = {row.product_id: row for row in decisions(db, day, location_id) if row.date == day}
    recorded = observed_day(db, location_id, day)
    manual = manual_batches(db, recorded.values())
    items = []
    for product in planning_products(db):
        point, row, seen = points.get((product.id, day.isoformat())), chosen.get(product.id), recorded.get(product.id)
        advised = None if point is None else point["demand"] if point["production"] is None else point["production"]
        items.append({
            "product_id": product.id, "product_name": product.name, "unit": product.unit,
            "price_kzt": product.price_kzt if product.price_known else None,
            "demand": point["demand"] if point else None,
            "planned": row.quantity if row and row.quantity is not None else advised,
            "recorded": {key: getattr(seen, key) for key in ("sold", "produced", "remaining")} if seen else None,
            # A day that came from a file is corrected in the file, not here.
            "editable": seen is None or seen.batch_id in manual,
        })
    return {"date": day, "location_id": location_id, "items": items}


def save_day(db, payload):
    require_row(db, BakeryLocation, payload.location_id, "Точка")
    validate_date(payload.date)
    if len({item.product_id for item in payload.items}) != len(payload.items):
        raise HTTPException(422, "Товар указан дважды")
    products = {product.id: product for product in planning_products(db)}
    if any(item.product_id not in products for item in payload.items):
        raise HTTPException(404, "Товар не найден")
    recorded = observed_day(db, payload.location_id, payload.date)
    manual = manual_batches(db, recorded.values())
    fresh = []
    for item in payload.items:
        row = recorded.get(item.product_id)
        values = {"sold": item.sold, "produced": item.produced, "remaining": item.remaining}
        if row is None:
            fresh.append((item.product_id, values))
        elif any(getattr(row, key) != value for key, value in values.items()):
            if row.batch_id not in manual:
                raise HTTPException(409, "Продажи за этот день загружены из файла. Исправьте файл и загрузите его снова")
            for key, value in values.items():
                setattr(row, key, value)
            # These came from the detailed form and described the old numbers.
            row.opening = row.waste = row.revenue = None
    if fresh:
        source = db.scalar(select(ApplicationSettings.workspace_mode))
        batch = ImportBatch(bakery_id=db.info["bakery_id"], file_sha256=hashlib.sha256(payload.model_dump_json().encode()).hexdigest(),
                            source_origin=source, source_label=MANUAL, sheet_name="", mapping_json="{}", imported_count=len(fresh), duplicate_count=0)
        db.add(batch)
        db.flush()
        for number, (product_id, values) in enumerate(fresh, 1):
            db.add(ForecastObservation(**values, date=payload.date, product_id=product_id, location_id=payload.location_id,
                                       bakery_id=db.info["bakery_id"], batch_id=batch.id, source_row=number, source_origin=source))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Дневной итог уже сохранён. Обновите страницу")
    return day_summary(db, payload, products)


def day_summary(db, payload, products):
    points = planned_points(db, payload.location_id, payload.date, payload.date)
    compared = [(item.sold, points[(item.product_id, payload.date.isoformat())]["demand"])
                for item in payload.items if (item.product_id, payload.date.isoformat()) in points]
    sold = sum(actual for actual, _ in compared)
    return {
        "date": payload.date,
        "sold": sum(item.sold for item in payload.items),
        "remaining": sum(item.remaining or 0 for item in payload.items),
        "remaining_value_kzt": sum((item.remaining or 0) * products[item.product_id].price_kzt for item in payload.items if products[item.product_id].price_known),
        "error_percent": round(sum(abs(actual - predicted) for actual, predicted in compared) / sold * 100, 1) if sold else None,
        # Nothing left means people may have wanted more: the recorded sales can be below the real demand.
        "sold_out": [products[item.product_id].name for item in payload.items if item.remaining == 0 and item.sold > 0],
        "knowledge": knowledge(observation_days(db, payload.location_id)),
    }


def observation_days(db, location_id: int) -> list[date]:
    return sorted(set(db.scalars(select(ForecastObservation.date).where(ForecastObservation.location_id == location_id).distinct())))


def knowledge(days: list[date]):
    streak = 0
    for index in range(len(days) - 1, -1, -1):
        if streak and days[index + 1] - days[index] != timedelta(days=1):
            break
        streak += 1
    following = next((step for step in KNOWLEDGE_STEPS if len(days) < step), None)
    return {"days": len(days), "next_step": following, "streak": streak}


def percent(part, whole):
    return round(part / whole * 100, 1) if whole else None


def week_json(db, location_id: int, end: date | None):
    location = require_row(db, BakeryLocation, location_id, "Точка")
    days = observation_days(db, location_id)
    result = {"bakery": db.get(Bakery, db.info["bakery_id"]).name, "location": location.name, "knowledge": knowledge(days),
              "first_date": days[0] if days else None, "last_date": days[-1] if days else None}
    if not days:
        return {**result, "period": None}
    end = min(end or days[-1], today_local())
    start, before = end - timedelta(days=6), end - timedelta(days=13)
    planned, tested = planned_points(db, location_id, start, end), tested_points(db, location_id)
    totals = {day: {"date": day, "sold": 0, "remaining": None} for day in (start + timedelta(days=n) for n in range(7))}
    now, previous = {"remaining": 0, "produced": 0, "value": 0}, {"remaining": 0, "produced": 0}
    score = {"ai": 0.0, "yesterday": 0.0, "actual": 0, "planned": 0, "tested": 0}
    products = []
    for product in planning_products(db):
        rows = [row for row in sales_history_rows(db, product.id, location_id) if row["date"] <= end]
        line = {"product_id": product.id, "product_name": product.name, "unit": product.unit, "sold": 0, "remaining": None, "sold_out_days": 0, "error": 0.0, "actual": 0}
        for index, row in enumerate(rows):
            day, left = row["date"], row.get("remaining")
            if day < before:
                continue
            bucket = now if day >= start else previous
            # Leftovers are compared as a share of baking, so only days with both numbers count.
            if left is not None and row["production"]:
                bucket["remaining"] += left
                bucket["produced"] += row["production"]
            if day < start:
                continue
            total = totals[day]
            total["sold"] += row["sales"]
            line["sold"] += row["sales"]
            if left is not None:
                total["remaining"] = (total["remaining"] or 0) + left
                line["remaining"] = (line["remaining"] or 0) + left
                line["sold_out_days"] += left == 0 and row["sales"] > 0
                if product.price_known:
                    now["value"] += left * product.price_kzt
            key = (product.id, day.isoformat())
            predicted = planned[key]["demand"] if key in planned else tested.get(key)
            if predicted is None or not index:
                continue
            score["planned" if key in planned else "tested"] += 1
            score["ai"] += abs(row["sales"] - predicted)
            score["yesterday"] += abs(row["sales"] - rows[index - 1]["sales"])
            score["actual"] += row["sales"]
            line["error"] += abs(row["sales"] - predicted)
            line["actual"] += row["sales"]
        if any(row["date"] >= start for row in rows):
            error, actual = line.pop("error"), line.pop("actual")
            products.append({**line, "error_percent": percent(error, actual)})
    ai, yesterday = percent(score["ai"], score["actual"]), percent(score["yesterday"], score["actual"])
    return {
        **result, "period": {"start": start, "end": end}, "closed_days": sum(start <= day <= end for day in days),
        "days": list(totals.values()), "products": sorted(products, key=lambda line: -line["sold"]),
        "sold": sum(line["sold"] for line in products),
        "leftovers": {"remaining": now["remaining"], "value_kzt": now["value"], "share_percent": percent(now["remaining"], now["produced"]),
                      "previous_share_percent": percent(previous["remaining"], previous["produced"])},
        "accuracy": {"ai_percent": ai, "yesterday_percent": yesterday, "planned_points": score["planned"], "tested_points": score["tested"],
                     "better_percent": round((1 - ai / yesterday) * 100) if ai is not None and yesterday else None},
    }
