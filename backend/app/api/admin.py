"""Explicit operator API, isolated from organization session authorization."""

from datetime import timedelta
import hmac
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.applications import application_json, latest_application, masked
from app.api.auth import create_reset_link
from app.api.trust import photo_response
from app.core.config import aware, get_settings, now_utc
from app.core.rate_limit import limiter, peer_key
from app.db.session import get_db
from app.models import (
    ApplicationSettings, AuthUser, Bakery, BakeryLocation, BillingInvoice, ComplaintPhoto, ErrorEvent, ForecastObservation, ForecastRun, LocationCheck,
    OrganizationApplication, SaveComplaint, SaveReview, Subscription,
)
from app.schemas import DEMO_DOMAIN, Input, clean_email
from app.services import billing, places, trust
from app.services.auth import replace_password
from app.services.mailer import send_email


def require_admin(request: Request):
    configured = get_settings().admin_token
    if not configured:
        raise HTTPException(503, "Администраторский API отключён")
    if len(configured) < 16:
        raise HTTPException(503, "Администраторский API отключён: ADMIN_TOKEN короче 16 символов, его можно подобрать")
    limiter.check("admin-ip", peer_key(request), limit=60, window=60)
    header = request.headers.get("authorization", "")
    supplied = header[7:] if header.startswith("Bearer ") and len(header) <= 1024 else ""
    if not hmac.compare_digest(supplied.encode(), configured.encode()):
        raise HTTPException(401, "Требуется токен администратора", headers={"WWW-Authenticate": "Bearer"})


router = APIRouter(prefix="/api/admin", tags=["Operator"], dependencies=[Depends(require_admin)])
DB = Annotated[Session, Depends(get_db)]


class EmailRequest(Input):
    email: str = Field(min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def valid_email(cls, value):
        return clean_email(value)


class ApproveRequest(EmailRequest):
    role: Literal["consumer", "business", "charity"]


class ResetPasswordRequest(EmailRequest):
    password: str = Field(min_length=10, max_length=128)


def real_users():
    return select(AuthUser).join(ApplicationSettings, ApplicationSettings.bakery_id == AuthUser.bakery_id).where(
        ApplicationSettings.workspace_mode == "real",
    )


def find_user(db, email):
    user = db.scalar(real_users().where(AuthUser.email == email).with_for_update())
    if user is None:
        raise HTTPException(404, "Учётная запись не найдена")
    return user


@router.get("/pending")
def pending(db: DB):
    rows = db.scalars(real_users().where(AuthUser.role == "consumer", AuthUser.requested_role.in_(["business", "charity"])).order_by(AuthUser.id))
    return {"users": [
        {"id": row.id, "email": row.email, "bakery_name": db.get(Bakery, row.bakery_id).name,
         "role": row.role, "requested_role": row.requested_role, "registered_at": aware(row.created_at),
         "application": application_json(latest_application(db, row.bakery_id), operator=True)}
        for row in rows
    ]}


@router.post("/approve")
def approve(payload: ApproveRequest, db: DB):
    user = find_user(db, payload.email)
    user.role = payload.role
    application = latest_application(db, user.bakery_id)
    if application is not None and application.status == "pending" and payload.role == application.role:
        close_application(application, "approved", "")
    db.commit()
    return {"id": user.id, "role": user.role, "message": "Роль обновлена"}


def close_application(row, status, note):
    row.status, row.note, row.decided_at = status, note, now_utc()
    # The number was needed for the check only.
    row.tax_id = masked(row.tax_id)


class ApplicationDecision(Input):
    status: Literal["approved", "rejected"]
    note: str = Field(default="", max_length=500)


@router.post("/applications/{application_id}/decision")
def decide_application(application_id: int, payload: ApplicationDecision, background: BackgroundTasks, db: DB):
    row = db.scalar(select(OrganizationApplication).where(OrganizationApplication.id == application_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Заявка не найдена")
    if row.status != "pending":
        raise HTTPException(409, "Заявка уже рассмотрена")
    if payload.status == "rejected" and len(payload.note) < 5:
        raise HTTPException(422, "Напишите причину отказа: её увидит заявитель")
    user = db.get(AuthUser, row.user_id)
    close_application(row, payload.status, payload.note)
    if payload.status == "approved":
        user.role = row.role
    else:
        user.requested_role = "consumer"
    db.commit()
    text = "Организация подтверждена. Теперь доступны все функции вашей роли." if payload.status == "approved" else f"Заявка отклонена. Причина: {payload.note}\nИсправьте данные и отправьте заявку ещё раз."
    background.add_task(send_email, user.email, "SaqtaFood: решение по заявке", f"{text}\n{get_settings().public_url.rstrip('/')}/account\n")
    return {"application": application_json(row, operator=True), "role": user.role}


@router.get("/places")
def place_checks(db: DB):
    """Addresses waiting for a decision."""
    rows = db.scalars(select(LocationCheck).where(LocationCheck.status == "pending").order_by(LocationCheck.id).limit(100))
    return {"checks": [{**places.check_json(row, operator=True), "bakery_name": db.get(Bakery, row.bakery_id).name,
                        "location_name": db.get(BakeryLocation, row.location_id).name, "neighbours": places.neighbours(db, row),
                        "confirmed_before": db.get(BakeryLocation, row.location_id).address if db.get(BakeryLocation, row.location_id).confirmed_at else None}
                       for row in rows]}


@router.get("/place-photos/{check_id}")
def place_photo(check_id: int, db: DB):
    row = db.get(LocationCheck, check_id)
    if row is None or row.photo is None:
        raise HTTPException(404, "Фото не найдено")
    return Response(row.photo, media_type="image/jpeg", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/places/{check_id}/decision")
def decide_place(check_id: int, payload: ApplicationDecision, background: BackgroundTasks, db: DB):
    row = db.scalar(select(LocationCheck).where(LocationCheck.id == check_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Проверка не найдена")
    if row.status != "pending":
        raise HTTPException(409, "Решение уже принято")
    if payload.status == "rejected" and len(payload.note) < 5:
        raise HTTPException(422, "Напишите причину отказа: её увидит заявитель")
    places.decide(db, row, payload.status, payload.note)
    db.commit()
    text = f"Адрес подтверждён: {row.address}. Он появился на карте Save." if payload.status == "approved" else f"Адрес не подтверждён. Причина: {payload.note}"
    for email in db.scalars(select(AuthUser.email).where(AuthUser.bakery_id == row.bakery_id)):
        background.add_task(send_email, email, "SaqtaFood: решение по адресу", f"{text}\n{get_settings().public_url.rstrip('/')}/account\n")
    return places.check_json(row, operator=True)


@router.get("/organizations")
def organizations(db: DB):
    """Everyone who works with a bakery or a charity account: how the pilot is going, in one list."""
    rows = db.scalars(real_users().where(or_(AuthUser.role != "consumer", AuthUser.requested_role != "consumer")).order_by(AuthUser.id.desc()).limit(300))
    result = []
    for user in rows:
        subscription = db.scalar(select(Subscription).where(Subscription.bakery_id == user.bakery_id))
        runs, last_run = db.execute(select(func.count(ForecastRun.id), func.max(ForecastRun.created_at)).where(ForecastRun.bakery_id == user.bakery_id)).one()
        days = db.scalar(select(func.count(func.distinct(ForecastObservation.date))).where(ForecastObservation.bakery_id == user.bakery_id))
        result.append({"id": user.bakery_id, "email": user.email, "bakery_name": db.get(Bakery, user.bakery_id).name, "role": user.role,
                       "registered_at": aware(user.created_at), "demo": user.email.endswith(DEMO_DOMAIN),
                       "access_until": aware(subscription.expires_at) if subscription and subscription.expires_at else None,
                       "is_trial": bool(subscription and subscription.is_trial), "forecast_runs": runs,
                       "last_forecast_at": aware(last_run) if last_run else None, "sales_days": days})
    return {"organizations": result}


class ExtendAccess(EmailRequest):
    days: int = Field(ge=1, le=120, strict=True)


@router.post("/extend-access")
def extend_access(payload: ExtendAccess, db: DB):
    """A longer free trial for a pilot bakery. Paid plans are changed through invoices only."""
    user = find_user(db, payload.email)
    row = db.scalar(select(Subscription).where(Subscription.bakery_id == user.bakery_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Подписка не найдена")
    if row.activated_at is None:
        billing.start_trial(db, row)
    if not row.is_trial:
        raise HTTPException(409, "У организации оплаченный тариф. Продлите его через счёт.")
    row.status = "active"
    row.expires_at = max(aware(row.expires_at), now_utc()) + timedelta(days=payload.days) if row.expires_at else now_utc() + timedelta(days=payload.days)
    db.commit()
    return {"email": user.email, "access_until": aware(row.expires_at)}


@router.post("/reset-link")
def reset_link(payload: EmailRequest, db: DB):
    """One-time link the operator passes to the owner personally, when email does not work."""
    user = find_user(db, payload.email)
    link = create_reset_link(db, user)
    db.commit()
    return {"link": link, "minutes": get_settings().password_reset_minutes}


@router.get("/complaints")
def complaints(db: DB, status: Literal["open", "confirmed", "rejected"] = "open"):
    rows = db.scalars(select(SaveComplaint).where(SaveComplaint.status == status).order_by(SaveComplaint.id.desc()).limit(100))
    result = []
    for row in rows:
        history = dict(db.execute(select(SaveComplaint.status, func.count()).where(SaveComplaint.buyer_id == row.buyer_id).group_by(SaveComplaint.status)).all())
        result.append({**trust.complaint_json(db, row), "seller": {**trust.seller_trust(db, row.bakery_id), "name": db.get(Bakery, row.bakery_id).name},
                       # A buyer whose complaints are always rejected deserves a closer look.
                       "buyer_history": {"confirmed": history.get("confirmed", 0), "rejected": history.get("rejected", 0)}})
    return {"complaints": result}


@router.get("/complaint-photos/{photo_id}")
def complaint_photo(photo_id: int, db: DB):
    photo = db.get(ComplaintPhoto, photo_id)
    if photo is None:
        raise HTTPException(404, "Фото не найдено")
    return photo_response(photo)


class ComplaintDecision(Input):
    status: Literal["confirmed", "rejected"]
    note: str = Field(min_length=10, max_length=500)
    suspend_seller: bool = False


@router.post("/complaints/{complaint_id}/decision")
def decide_complaint(complaint_id: int, payload: ComplaintDecision, background: BackgroundTasks, db: DB):
    row = db.scalar(select(SaveComplaint).where(SaveComplaint.id == complaint_id).with_for_update())
    if row is None:
        raise HTTPException(404, "Жалоба не найдена")
    if row.status != "open":
        raise HTTPException(409, "Решение уже принято")
    if payload.suspend_seller and payload.status != "confirmed":
        raise HTTPException(422, "Остановить продавца можно только по подтверждённой жалобе")
    row.status, row.note, row.decided_at = payload.status, payload.note, now_utc()
    if payload.suspend_seller:
        trust.suspend_seller(db, row.bakery_id, payload.note)
    db.commit()
    result = "подтверждена" if payload.status == "confirmed" else "отклонена"
    for email in db.scalars(select(AuthUser.email).where(or_(AuthUser.id == row.buyer_id, AuthUser.bakery_id == row.bakery_id))):
        background.add_task(send_email, email, f"SaqtaFood Save: решение по заказу #{row.order_id}", f"Жалоба {result}. {payload.note}\n")
    return trust.complaint_json(db, row)


@router.get("/reviews")
def reviews(db: DB):
    rows = db.scalars(select(SaveReview).order_by(SaveReview.id.desc()).limit(100))
    return {"reviews": [{**trust.review_json(row), "seller_name": db.get(Bakery, row.bakery_id).name} for row in rows]}


class HideReview(Input):
    reason: str = Field(min_length=5, max_length=300)


@router.post("/reviews/{review_id}/hide")
def hide_review(review_id: int, payload: HideReview, db: DB):
    """For insults, personal data or advertising. A low rating alone is not a reason."""
    row = db.get(SaveReview, review_id)
    if row is None:
        raise HTTPException(404, "Отзыв не найден")
    row.hidden, row.hidden_reason = True, payload.reason
    db.commit()
    return trust.review_json(row)


@router.get("/errors")
def errors(db: DB):
    rows = db.scalars(select(ErrorEvent).order_by(ErrorEvent.last_seen_at.desc()).limit(50))
    return {"errors": [{"id": row.id, "source": row.source, "kind": row.kind, "place": row.place, "times": row.times,
                        "first_seen_at": aware(row.created_at), "last_seen_at": aware(row.last_seen_at)} for row in rows]}


@router.get("/setup")
def setup():
    """Which parts of the server are ready for real bakeries. Values of the settings are never returned."""
    settings = get_settings()
    return {"email": bool(settings.smtp_host), "operator_email": bool(settings.operator_email), "support_contact": bool(settings.support_contact),
            "real_payments": bool(settings.tiptop_public_id and settings.tiptop_api_secret and not settings.billing_test_mode),
            "payment_simulator": settings.billing_simulator, "public_url": settings.public_url}


@router.get("/backup")
def backup(db: DB):
    from app.services.backup import save
    content = save(db.get_bind())
    name = f"saqtafood-{now_utc():%Y-%m-%d-%H%M}.zip"
    return Response(content, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: DB):
    user = find_user(db, payload.email)
    replace_password(db, user, payload.password)
    db.commit()
    return {"id": user.id, "message": "Пароль обновлён, все сессии завершены"}


class MarkPaidRequest(Input):
    reference: str = Field(min_length=2, max_length=120)


@router.get("/invoices")
def invoices(db: DB, status: Literal["pending", "paid", "cancelled", "failed"] | None = None):
    query = select(BillingInvoice).order_by(BillingInvoice.id.desc()).limit(200)
    if status:
        query = query.where(BillingInvoice.status == status)
    return {"invoices": [{**billing.invoice_json(row), "bakery_name": db.get(Bakery, row.bakery_id).name}
                         for row in db.scalars(query)]}


@router.post("/invoices/{number}/mark-paid")
def mark_invoice_paid(number: str, payload: MarkPaidRequest, db: DB):
    """Operator confirms a bank transfer / Kaspi payment found on the account statement."""
    row = billing.find_invoice(db, number)
    if row is None:
        raise HTTPException(404, "Счёт не найден")
    if row.method != "transfer":
        raise HTTPException(409, "Карточные платежи подтверждает платёжный сервис")
    changed = billing.mark_paid(db, row, reference=payload.reference)
    db.commit()
    return {**billing.invoice_json(row), "changed": changed}


@router.post("/send-reminders")
def send_reminders(db: DB):
    sent = billing.send_reminders(db)
    db.commit()
    return {"sent": sent}
