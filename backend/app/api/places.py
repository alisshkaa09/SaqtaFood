"""A bakery marks its place on the map and proves it; buyers see confirmed places only."""
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Form, HTTPException, UploadFile
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.applications import current_user
from app.core.config import get_settings
from app.core.rate_limit import limiter
from app.db.session import get_db, require_row, scoped_db
from app.models import Bakery, BakeryLocation, LocationCheck
from app.schemas import Input
from app.services import places
from app.services.mailer import send_email
from app.services.photos import normalize_photo

router = APIRouter(prefix="/api/places", tags=["Addresses"])
DB = Annotated[Session, Depends(get_db)]
Scoped = Annotated[Session, Depends(scoped_db)]
MAX_PHOTO_MB = 10


class CheckRequest(Input):
    address: str = Field(min_length=3, max_length=250)
    city: str = Field(min_length=2, max_length=100)
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    device_lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    device_lng: float = Field(ge=-180, le=180, allow_inf_nan=False)
    accuracy: float = Field(ge=0, le=10_000_000, allow_inf_nan=False)
    photo: UploadFile


@router.get("/map")
def public_map(db: DB):
    return {"places": places.public_places(db)}


def seller(db):
    user = current_user(db)
    if "business" not in (user.role, user.requested_role):
        raise HTTPException(403, "Адрес подтверждают пекарни и кафе, которые продают в Save")
    return user


@router.get("")
def mine(db: Scoped):
    seller(db)
    return {"places": [places.place_json(db, row) for row in db.scalars(select(BakeryLocation).order_by(BakeryLocation.id))]}


@router.post("/{location_id}/check", status_code=201)
def send_check(location_id: int, background: BackgroundTasks, db: Scoped, payload: Annotated[CheckRequest, Form(media_type="multipart/form-data")]):
    user = seller(db)
    location = require_row(db, BakeryLocation, location_id, "Точка")
    if not any(letter.isdigit() for letter in payload.address):
        raise HTTPException(422, "Укажите улицу и номер дома")
    limiter.check("place-check", str(user.id), limit=20, window=86_400)
    latest = places.latest_check(db, location.id)
    if latest is not None and latest.status == "pending":
        raise HTTPException(409, "Адрес уже на проверке")
    distance = places.measure((payload.lat, payload.lng), (payload.device_lat, payload.device_lng), payload.accuracy)
    content = normalize_photo(payload.photo.file.read(MAX_PHOTO_MB * 1024 * 1024 + 1), MAX_PHOTO_MB)
    db.add(LocationCheck(bakery_id=user.bakery_id, location_id=location.id, address=payload.address, city=payload.city, lat=payload.lat, lng=payload.lng,
                         distance_m=distance, accuracy_m=round(payload.accuracy), photo=content))
    db.commit()
    settings = get_settings()
    if settings.operator_email:
        background.add_task(send_email, settings.operator_email, "SaqtaFood: проверьте адрес",
                            f"{db.get(Bakery, user.bakery_id).name} просит подтвердить адрес: {payload.address}.\nОткройте {settings.public_url.rstrip('/')}/admin\n")
    return places.place_json(db, location)
