"""Reviews, complaints and seller answers in Save."""
from typing import Annotated, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings, now_utc
from app.core.rate_limit import limiter
from app.db.session import get_db
from app.models import ApplicationSettings, AuthUser, ComplaintPhoto, Order, Product, SaveComplaint, SaveReview, SurplusListing
from app.schemas import Input
from app.services import trust
from app.services.auth import authenticated_user
from app.services.mailer import send_email
from app.services.photos import normalize_photo

router = APIRouter(prefix="/api/market", tags=["SaqtaFood Save"])
DB = Annotated[Session, Depends(get_db)]
MAX_PHOTOS = 4


def own_order(db, user, order_id):
    row = db.scalar(select(Order).where(Order.id == order_id).with_for_update())
    # A seller is never a buyer of its own food: no praise and no complaints about itself.
    if row is None or row.buyer_id != user.id or trust.bought_from_itself(db, row):
        raise HTTPException(404, "Заказ не найден")
    return row


def seller_row(db, user, model, row_id, message):
    row = db.get(model, row_id)
    if row is None or user.role != "business" or row.bakery_id != user.bakery_id:
        raise HTTPException(404, message)
    return row


@router.get("/status")
def status(db: DB):
    partners, needed = trust.partner_count(db), get_settings().save_min_partners
    return {"open": partners >= needed, "partners_needed": needed}


@router.get("/sellers/{bakery_id}/reviews")
def seller_reviews(bakery_id: int, db: DB):
    real = db.scalar(select(ApplicationSettings.workspace_mode).where(ApplicationSettings.bakery_id == bakery_id)) == "real"
    # Buyers are organizations in the database too; their names are not public.
    if not real or not (db.scalar(select(AuthUser.id).where(AuthUser.bakery_id == bakery_id, AuthUser.role == "business"))
                        or db.scalar(select(SurplusListing.id).join(Product).where(Product.bakery_id == bakery_id).limit(1))):
        raise HTTPException(404, "Продавец не найден")
    return trust.seller_reviews(db, bakery_id)


class ReviewRequest(Input):
    rating: int = Field(ge=1, le=5, strict=True)
    text: str = Field(default="", max_length=500)


@router.post("/orders/{order_id}/review", status_code=201)
def review(order_id: int, payload: ReviewRequest, request: Request, db: DB):
    user = authenticated_user(db, request)
    order = own_order(db, user, order_id)
    if not trust.can_review(order):
        raise HTTPException(409, "Отзыв можно оставить в течение 14 дней после получения заказа")
    if db.scalar(select(SaveReview.id).where(SaveReview.order_id == order.id)):
        raise HTTPException(409, "Отзыв по этому заказу уже есть")
    row = SaveReview(order_id=order.id, bakery_id=order.bakery_id, buyer_id=user.id, rating=payload.rating, text=payload.text)
    db.add(row)
    db.commit()
    return trust.review_json(row)


@router.post("/orders/{order_id}/complaint", status_code=201)
def complaint(order_id: int, request: Request, background: BackgroundTasks, db: DB,
              kind: Annotated[Literal["expired", "spoiled", "allergen", "wrong", "not_given", "other"], Form()],
              text: Annotated[str, Form(min_length=10, max_length=1000)], photos: Annotated[list[UploadFile], File()] = []):  # noqa: B006
    user = authenticated_user(db, request)
    limiter.check("complaint", str(user.id), limit=10, window=86_400)
    order = own_order(db, user, order_id)
    if len(photos) > MAX_PHOTOS:
        raise HTTPException(422, "Можно приложить не больше 4 фото")
    images = [normalize_photo(photo.file.read(10 * 1024 * 1024 + 1), 10) for photo in photos]
    text = text.strip()
    if len(text) < 10:
        raise HTTPException(422, "Опишите проблему хотя бы в нескольких словах")
    # Pausing the offer returns its stock to the seller's inventory.
    db.info.update(bakery_id=order.bakery_id, user_id=user.id)
    row = trust.file_complaint(db, order, user, kind, text, images)
    db.info.pop("bakery_id")
    db.commit()
    settings = get_settings()
    seller = db.scalar(select(AuthUser.email).where(AuthUser.bakery_id == row.bakery_id))
    link = settings.public_url.rstrip("/")
    background.add_task(send_email, seller, f"SaqtaFood Save: жалоба по заказу #{order.id}",
                        f"Покупатель сообщил о проблеме с заказом #{order.id}. Откройте «Мои заявки» и ответьте:\n{link}/save\n")
    if settings.operator_email:
        background.add_task(send_email, settings.operator_email, f"SaqtaFood Save: жалоба по заказу #{order.id}", f"Нужно решение:\n{link}/admin\n")
    return trust.complaint_json(db, row)


class Reply(Input):
    text: str = Field(min_length=2, max_length=1000)


@router.post("/complaints/{complaint_id}/reply")
def reply_to_complaint(complaint_id: int, payload: Reply, request: Request, db: DB):
    row = seller_row(db, authenticated_user(db, request), SaveComplaint, complaint_id, "Жалоба не найдена")
    if row.status != "open" or row.seller_reply:
        raise HTTPException(409, "Ответ уже отправлен или жалоба закрыта")
    row.seller_reply, row.seller_replied_at = payload.text, now_utc()
    db.commit()
    return trust.complaint_json(db, row)


class ReviewReply(Input):
    text: str = Field(min_length=2, max_length=500)


@router.post("/reviews/{review_id}/reply")
def reply_to_review(review_id: int, payload: ReviewReply, request: Request, db: DB):
    row = seller_row(db, authenticated_user(db, request), SaveReview, review_id, "Отзыв не найден")
    if row.reply:
        raise HTTPException(409, "Вы уже ответили на этот отзыв")
    row.reply = payload.text
    db.commit()
    return trust.review_json(row)


@router.get("/complaint-photos/{photo_id}")
def complaint_photo(photo_id: int, request: Request, db: DB):
    user = authenticated_user(db, request)
    photo = db.get(ComplaintPhoto, photo_id)
    row = db.get(SaveComplaint, photo.complaint_id) if photo else None
    if row is None or not (row.buyer_id == user.id or (user.role == "business" and user.bakery_id == row.bakery_id)):
        raise HTTPException(404, "Фото не найдено")
    return photo_response(photo)


def photo_response(photo):
    return Response(photo.content, media_type="image/jpeg", headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})
