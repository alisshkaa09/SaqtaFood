"""An account asks to become a verified seller or charity; the operator decides."""
import re
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import aware, get_settings
from app.core.rate_limit import limiter
from app.db.session import scoped_db
from app.models import AuthUser, Bakery, OrganizationApplication, Subscription
from app.schemas import ContactConsent
from app.services.billing import start_trial
from app.services.mailer import send_email

router = APIRouter(prefix="/api/application", tags=["Organization access"])
DB = Annotated[Session, Depends(scoped_db)]
FORMS = {"business": {"ip", "too", "self", "other"}, "charity": {"fund", "too", "other"}}


def valid_tax_id(value: str) -> bool:
    """Control digit of a Kazakhstan BIN/IIN."""
    if not re.fullmatch(r"[0-9]{12}", value) or len(set(value)) == 1:
        return False
    digits = [int(char) for char in value]
    control = sum(digit * (index + 1) for index, digit in enumerate(digits[:11])) % 11
    if control == 10:
        control = sum(digit * ((index + 2) % 11 + 1) for index, digit in enumerate(digits[:11])) % 11
    return control == digits[11]


def masked(value: str) -> str:
    return "*" * 8 + value[-4:]


class ApplicationRequest(ContactConsent):
    role: Literal["business", "charity"]
    legal_form: Literal["ip", "too", "self", "fund", "other"]
    legal_name: str = Field(min_length=2, max_length=160)
    tax_id: str = Field(max_length=20)
    contact_name: str = Field(min_length=2, max_length=100)
    link: str = Field(default="", max_length=300)
    comment: str = Field(default="", max_length=500)
    rules_accepted: Literal[True]

    @field_validator("tax_id")
    @classmethod
    def check_tax_id(cls, value):
        value = re.sub(r"\s", "", value)
        if not valid_tax_id(value):
            raise ValueError("Проверьте БИН или ИИН: нужно 12 цифр без ошибок")
        return value

    @field_validator("link")
    @classmethod
    def web_link(cls, value):
        # Shown to the operator as a link, so nothing but a web address may pass.
        if value and not re.match(r"https?://", value, re.IGNORECASE):
            value = "https://" + value
        if value and (any(char.isspace() for char in value) or "." not in value):
            raise ValueError("Укажите ссылку на сайт, 2ГИС или Instagram")
        return value


def application_json(row: OrganizationApplication | None, *, operator=False):
    if row is None:
        return None
    result = {key: getattr(row, key) for key in ("id", "role", "legal_form", "legal_name", "contact_name", "link", "comment", "status", "note")}
    return {**result, "tax_id": row.tax_id if operator else masked(row.tax_id), "contact_phone": row.contact_phone,
            "created_at": aware(row.created_at), "decided_at": aware(row.decided_at) if row.decided_at else None}


def latest_application(db, bakery_id):
    return db.scalar(select(OrganizationApplication).where(OrganizationApplication.bakery_id == bakery_id)
                     .order_by(OrganizationApplication.id.desc()).limit(1))


def current_user(db) -> AuthUser:
    user = db.get(AuthUser, db.info.get("user_id")) if db.info.get("user_id") else None
    if user is None:
        raise HTTPException(403, "Заявки недоступны в демонстрационном пространстве")
    return user


@router.get("")
def read(db: DB):
    return {"application": application_json(latest_application(db, current_user(db).bakery_id))}


@router.post("", status_code=201)
def submit(payload: ApplicationRequest, background: BackgroundTasks, db: DB):
    user = current_user(db)
    limiter.check("application", str(user.id), limit=10, window=86_400)
    if user.role != "consumer":
        raise HTTPException(409, "Организация уже подтверждена")
    if payload.legal_form not in FORMS[payload.role]:
        raise HTTPException(422, "Выберите форму организации, которая подходит к роли")
    latest = latest_application(db, user.bakery_id)
    if latest is not None and latest.status == "pending":
        raise HTTPException(409, "Заявка уже на проверке")
    row = OrganizationApplication(
        bakery_id=user.bakery_id, user_id=user.id, role=payload.role, legal_form=payload.legal_form, legal_name=payload.legal_name,
        tax_id=payload.tax_id, contact_name=payload.contact_name, contact_phone=payload.customer_phone, link=payload.link, comment=payload.comment)
    db.add(row)
    user.requested_role = payload.role
    if payload.role == "business":
        subscription = db.scalar(select(Subscription).where(Subscription.bakery_id == user.bakery_id))
        # A buyer who turns out to own a bakery gets the same one-time trial as at registration.
        if subscription is not None and subscription.activated_at is None:
            start_trial(db, subscription)
    db.commit()
    settings = get_settings()
    if settings.operator_email:
        name = db.get(Bakery, user.bakery_id).name
        background.add_task(send_email, settings.operator_email, "SaqtaFood: новая заявка",
                            f"{name} просит подтвердить организацию.\nОткройте {settings.public_url.rstrip('/')}/admin\n")
    return {"application": application_json(row)}
