"""Buyer reviews and complaints for Save.

A review needs an order collected with the pickup code. A complaint keeps the facts the system
knows by itself (what the seller declared at booking, when the order was handed over) next to the
buyer's photos, waits for the seller's answer, and ends with the operator's decision.
"""
from datetime import datetime, timedelta
import json

from fastapi import HTTPException
from sqlalchemy import func, select

from app.core.config import aware, now_utc
from app.models import (
    ApplicationSettings, AuthUser, Bakery, ComplaintPhoto, Order, OrderEvent, OrderItem, OrganizationApplication, Product, SaveComplaint,
    SaveReview, SurplusListing,
)

REVIEW_DAYS = 14
COMPLAINT_HOURS = 72
# One or two opinions are not a rating yet.
MIN_REVIEWS_FOR_RATING = 3
CONFIRMED_VISIBLE_DAYS = 180
PHOTO_KINDS = {"expired", "spoiled", "allergen", "wrong"}
# Food that may hurt someone: the offer stops until the operator decides.
DANGEROUS_KINDS = {"expired", "spoiled", "allergen"}


def seller_trust(db, bakery_id):
    cache = db.info.setdefault("seller_trust", {})
    if bakery_id not in cache:
        # Every buyer has one voice, however many orders and reviews they have.
        voices = (select(func.count(SaveReview.id).label("reviews"), func.avg(SaveReview.rating).label("rating"))
                  .where(SaveReview.bakery_id == bakery_id, SaveReview.hidden.is_(False)).group_by(SaveReview.buyer_id).subquery())
        buyers, count, average = db.execute(select(func.count(), func.coalesce(func.sum(voices.c.reviews), 0), func.avg(voices.c.rating))
                                            .select_from(voices)).one()
        confirmed = db.scalar(select(func.count(SaveComplaint.id)).where(
            SaveComplaint.bakery_id == bakery_id, SaveComplaint.status == "confirmed",
            SaveComplaint.decided_at >= now_utc() - timedelta(days=CONFIRMED_VISIBLE_DAYS)))
        cache[bakery_id] = {"id": bakery_id, "reviews": int(count),
                            "rating": round(float(average), 1) if buyers >= MIN_REVIEWS_FOR_RATING else None,
                            "confirmed_complaints": confirmed}
    return cache[bakery_id]


def order_items(db, order):
    return list(db.scalars(select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.id)))


def booked_product(db, item, offer=None):
    """The name the buyer saw. The seller may rename the product later."""
    return (item.declared or {}).get("product") or db.get(Product, (offer or db.get(SurplusListing, item.listing_id)).product_id).name


def bought_from_itself(db, order):
    buyer = db.get(AuthUser, order.buyer_id) if order.buyer_id else None
    return buyer is not None and buyer.bakery_id == order.bakery_id


def can_review(order):
    return (order.status == "collected" and order.collected_at is not None
            and now_utc() <= aware(order.collected_at) + timedelta(days=REVIEW_DAYS))


def complaint_kinds(db, order, items=None):
    """Which problems can still be reported for this order."""
    now = now_utc()
    if order.status == "collected" and order.collected_at is not None:
        return ["expired", "spoiled", "allergen", "wrong", "other"] if now <= aware(order.collected_at) + timedelta(hours=COMPLAINT_HOURS) else []
    items = order_items(db, order) if items is None else items
    if not items or order.status not in {"reserved", "cancelled"}:
        return []
    offer = db.get(SurplusListing, items[0].listing_id)
    start, end = aware(offer.pickup_start), aware(offer.pickup_deadline)
    if items[0].declared:
        # Moving the window after the booking does not take the complaint away.
        start = min(start, datetime.fromisoformat(items[0].declared["pickup_start"]))
        end = max(end, datetime.fromisoformat(items[0].declared["pickup_deadline"]))
    if not start <= now <= end + timedelta(hours=COMPLAINT_HOURS):
        return []
    if order.status == "cancelled":
        cancelled = db.scalar(select(OrderEvent.created_at).where(OrderEvent.order_id == order.id, OrderEvent.status == "cancelled")
                              .order_by(OrderEvent.id.desc()).limit(1))
        # Cancelled before the pickup window opened: nobody was waiting at the counter.
        if cancelled is None or aware(cancelled) < start:
            return []
    return ["not_given"]


def order_facts(db, order, items):
    item = items[0]
    offer = db.get(SurplusListing, item.listing_id)
    declared = item.declared or {"expires_at": aware(offer.expires_at).isoformat() if offer.expires_at else None,
                                 "pickup_start": aware(offer.pickup_start).isoformat(), "pickup_deadline": aware(offer.pickup_deadline).isoformat(),
                                 "description": offer.description, "ingredients": offer.ingredients, "allergens": offer.allergens}
    return {"product": booked_product(db, item, offer), "quantity": item.quantity, "unit_price_kzt": item.unit_price_kzt,
            "booked_at": aware(order.created_at).isoformat(), "collected_at": aware(order.collected_at).isoformat() if order.collected_at else None,
            "pickup_code_confirmed": order.status == "collected", "filed_at": now_utc().isoformat(),
            # False: the order was made before the declared data was saved with each order.
            "declared_at_booking": item.declared is not None, "declared": declared}


def review_json(row):
    return {"id": row.id, "rating": row.rating, "text": row.text, "reply": row.reply, "created_at": aware(row.created_at),
            "hidden": row.hidden, "hidden_reason": row.hidden_reason}


def complaint_json(db, row):
    photos = db.scalars(select(ComplaintPhoto.id).where(ComplaintPhoto.complaint_id == row.id).order_by(ComplaintPhoto.id))
    return {"id": row.id, "order_id": row.order_id, "kind": row.kind, "text": row.text, "status": row.status, "facts": json.loads(row.facts_json),
            "seller_reply": row.seller_reply, "seller_replied_at": aware(row.seller_replied_at) if row.seller_replied_at else None,
            "note": row.note, "created_at": aware(row.created_at), "decided_at": aware(row.decided_at) if row.decided_at else None,
            "photos": list(photos)}


def order_feedback(db, order, actor):
    """Review and complaint of an order, for its buyer and its seller only."""
    if actor is None:
        return {}
    buyer, seller = actor.id == order.buyer_id and actor.bakery_id != order.bakery_id, actor.role == "business" and actor.bakery_id == order.bakery_id
    if not buyer and not seller:
        return {}
    review = db.scalar(select(SaveReview).where(SaveReview.order_id == order.id))
    complaint = db.scalar(select(SaveComplaint).where(SaveComplaint.order_id == order.id))
    return {"review": review_json(review) if review else None, "complaint": complaint_json(db, complaint) if complaint else None,
            "can_review": buyer and review is None and can_review(order),
            "complaint_kinds": complaint_kinds(db, order) if buyer and complaint is None else []}


def dangerous_complaint_open(db, listing_id):
    return db.scalar(select(SaveComplaint.id).where(SaveComplaint.listing_id == listing_id, SaveComplaint.status == "open",
                                                    SaveComplaint.kind.in_(DANGEROUS_KINDS)).limit(1)) is not None


def stopped_batch(db, product):
    """The same food cannot be published again under a new offer while a dangerous complaint about it is open."""
    rows = db.execute(select(Product.name, SurplusListing.expires_at, SurplusListing.pickup_deadline)
                      .join(SurplusListing, SurplusListing.product_id == Product.id)
                      .join(SaveComplaint, SaveComplaint.listing_id == SurplusListing.id)
                      .where(SaveComplaint.bakery_id == product.bakery_id, SaveComplaint.status == "open", SaveComplaint.kind.in_(DANGEROUS_KINDS)))
    return any(name.casefold() == product.name.casefold() and aware(expires or deadline) > now_utc() for name, expires, deadline in rows)


def pause_listing(db, listing_id):
    from app.schemas import ListingPatch
    from app.services.marketplace import patch_listing
    if db.get(SurplusListing, listing_id).status == "active":
        patch_listing(db, listing_id, ListingPatch(status="inactive"))


def file_complaint(db, order, user, kind, text, photos):
    items = order_items(db, order)
    if db.scalar(select(SaveComplaint.id).where(SaveComplaint.order_id == order.id)):
        raise HTTPException(409, "Жалоба по этому заказу уже отправлена")
    if kind not in complaint_kinds(db, order, items):
        raise HTTPException(409, "По этому заказу такую жалобу отправить нельзя: истёк срок или не подходит статус")
    if kind in PHOTO_KINDS and not photos:
        raise HTTPException(422, "Приложите хотя бы одно фото продукта или этикетки")
    row = SaveComplaint(order_id=order.id, listing_id=items[0].listing_id, bakery_id=order.bakery_id, buyer_id=user.id, kind=kind, text=text,
                        facts_json=json.dumps(order_facts(db, order, items), ensure_ascii=False))
    db.add(row)
    db.flush()
    db.add_all(ComplaintPhoto(complaint_id=row.id, content=content) for content in photos)
    if kind in DANGEROUS_KINDS:
        pause_listing(db, row.listing_id)
    db.flush()
    return row


def suspend_seller(db, bakery_id, reason):
    """Take the seller off Save: offers closed, waiting orders cancelled, a new application is required."""
    from app.services import places
    from app.services.marketplace import transition_order
    user = db.scalar(select(AuthUser).where(AuthUser.bakery_id == bakery_id))
    offers = list(db.scalars(select(SurplusListing.id).join(Product).where(Product.bakery_id == bakery_id, SurplusListing.status == "active")))
    for listing_id in offers:
        pause_listing(db, listing_id)
    for order_id in list(db.scalars(select(Order.id).where(Order.bakery_id == bakery_id, Order.status.in_(["reserved", "pending"])))):
        transition_order(db, order_id, "cancel", expired=True)
    # A seller who comes back proves the address again.
    places.withdraw(db, bakery_id)
    if user is not None:
        user.role = user.requested_role = "consumer"
        application = db.scalar(select(OrganizationApplication).where(OrganizationApplication.bakery_id == bakery_id)
                                .order_by(OrganizationApplication.id.desc()).limit(1))
        if application is not None:
            application.status, application.note, application.decided_at = "rejected", reason, now_utc()
    db.flush()


def partner_count(db):
    """Approved real sellers; the presentation bakery does not count."""
    return db.scalar(select(func.count(AuthUser.id)).join(ApplicationSettings, ApplicationSettings.bakery_id == AuthUser.bakery_id).where(
        AuthUser.role == "business", ApplicationSettings.workspace_mode == "real", AuthUser.email.not_like("%@demo.saqta.test")))


def seller_reviews(db, bakery_id):
    rows = db.scalars(select(SaveReview).where(SaveReview.bakery_id == bakery_id, SaveReview.hidden.is_(False))
                      .order_by(SaveReview.id.desc()).limit(50))
    result = []
    for row in rows:
        order = db.get(Order, row.order_id)
        names = [booked_product(db, item) for item in order_items(db, order)]
        # No buyer name: the confirmed purchase is what matters.
        result.append({"id": row.id, "rating": row.rating, "text": row.text, "reply": row.reply, "created_at": aware(row.created_at), "products": names})
    return {"business_name": db.get(Bakery, bakery_id).name, **seller_trust(db, bakery_id), "items": result}
