"""Where a bakery really is. A person at the counter proves it, the operator confirms it.

The phone's position is compared with the point and thrown away: only the distance is stored.
A position can be faked by a skilled person, so it never confirms an address without the operator.
"""
from math import asin, cos, radians, sin, sqrt

from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.config import aware, get_settings, now_utc
from app.models import ApplicationSettings, AuthUser, Bakery, BakeryLocation, LocationCheck, Product, SurplusListing
from app.schemas import DEMO_DOMAIN

# Kazakhstan with a small margin.
LAT, LNG = (40.4, 55.6), (46.3, 87.5)
MAX_DISTANCE_M = 200
# A phone in a building is usually right within 20-100 metres. A computer often knows only the city.
MAX_ACCURACY_M = 200
SAME_PLACE_M = 50


def distance_m(lat1, lng1, lat2, lng2):
    a = sin(radians(lat2 - lat1) / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lng2 - lng1) / 2) ** 2
    return 2 * 6_371_000 * asin(sqrt(min(1, a)))


def measure(point, device, accuracy):
    """Distance between the point on the map and the phone that was asked."""
    if not (LAT[0] <= point[0] <= LAT[1] and LNG[0] <= point[1] <= LNG[1]):
        raise HTTPException(422, "Поставьте точку на карте Казахстана")
    if accuracy > MAX_ACCURACY_M:
        raise HTTPException(422, "Телефон определил место слишком неточно. Включите точную геопозицию, подойдите к окну или входу и попробуйте снова.")
    distance = distance_m(*point, *device)
    if distance > MAX_DISTANCE_M:
        raise HTTPException(422, "Вы далеко от этой точки. Отправьте проверку с телефона, когда будете в пекарне, или поправьте точку на карте.")
    return round(distance)


def check_json(row, *, operator=False):
    if row is None:
        return None
    result = {key: getattr(row, key) for key in ("id", "location_id", "address", "city", "lat", "lng", "status", "note")}
    if operator:
        result |= {"distance_m": row.distance_m, "accuracy_m": row.accuracy_m, "has_photo": row.photo is not None}
    return {**result, "created_at": aware(row.created_at)}


def latest_check(db, location_id):
    return db.scalar(select(LocationCheck).where(LocationCheck.location_id == location_id).order_by(LocationCheck.id.desc()).limit(1))


def place_json(db, row):
    return {"id": row.id, "name": row.name, "address": row.address, "city": row.city, "lat": row.lat, "lng": row.lng,
            "confirmed": row.confirmed_at is not None, "check": check_json(latest_check(db, row.id))}


def confirmed_places(db):
    """Points of approved sellers only. Bakeries that use the forecast alone stay private."""
    return (select(BakeryLocation).join(AuthUser, AuthUser.bakery_id == BakeryLocation.bakery_id)
            .join(ApplicationSettings, ApplicationSettings.bakery_id == BakeryLocation.bakery_id)
            .where(BakeryLocation.confirmed_at.is_not(None), AuthUser.role == "business", ApplicationSettings.workspace_mode == "real",
                   AuthUser.email.not_like(f"%{DEMO_DOMAIN}")).distinct())


def public_places(db):
    offers = dict(db.execute(
        select(SurplusListing.location_id, func.count()).join(Product)
        .where(SurplusListing.status == "active", SurplusListing.available_quantity > 0, SurplusListing.pickup_deadline > now_utc(),
               SurplusListing.is_test_data.is_(False), Product.is_test_data.is_(False))
        .group_by(SurplusListing.location_id)).all())
    return [{"id": row.id, "business_name": db.get(Bakery, row.bakery_id).name, "name": row.name, "address": row.address, "city": row.city,
             "lat": row.lat, "lng": row.lng, "offers": offers.get(row.id, 0)} for row in db.scalars(confirmed_places(db).limit(500))]


def neighbours(db, check):
    """Other bakeries confirmed at the same spot: a mall, or somebody using a foreign address."""
    rows = db.scalars(select(BakeryLocation).where(BakeryLocation.confirmed_at.is_not(None), BakeryLocation.bakery_id != check.bakery_id))
    return sorted({db.get(Bakery, row.bakery_id).name for row in rows if distance_m(check.lat, check.lng, row.lat, row.lng) <= SAME_PLACE_M})


def require_confirmed_place(db, location):
    """Nobody sends a buyer to an address that was never checked."""
    if get_settings().workspace_mode == "demo" or location.confirmed_at is not None:
        return
    user = db.get(AuthUser, db.info["user_id"]) if db.info.get("user_id") else None
    if user is None or not user.email.endswith(DEMO_DOMAIN):
        raise HTTPException(409, "Сначала подтвердите адрес этой точки на странице «Мой аккаунт»")


def decide(db, check, status, note):
    check.status, check.note, check.decided_at = status, note, now_utc()
    # The photo was needed for the check only.
    check.photo = None
    if status == "approved":
        location = db.get(BakeryLocation, check.location_id)
        location.address, location.city, location.lat, location.lng = check.address, check.city, check.lat, check.lng
        location.confirmed_at = check.decided_at


def withdraw(db, bakery_id):
    for row in db.scalars(select(BakeryLocation).where(BakeryLocation.bakery_id == bakery_id)):
        row.confirmed_at = None
