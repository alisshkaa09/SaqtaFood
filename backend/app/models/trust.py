"""Organization applications, buyer reviews, complaints with evidence, and the error journal."""
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.session import Base
from app.models import TimestampMixin


class OrganizationApplication(TimestampMixin, Base):
    __tablename__ = "organization_applications"
    id: Mapped[int] = mapped_column(primary_key=True)
    bakery_id: Mapped[int] = mapped_column(ForeignKey("bakeries.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("auth_users.id"), index=True)
    role: Mapped[str] = mapped_column(String(20))
    legal_form: Mapped[str] = mapped_column(String(10))
    legal_name: Mapped[str] = mapped_column(String(160))
    # Full number only while the operator checks it; masked after the decision.
    tax_id: Mapped[str] = mapped_column(String(12))
    contact_name: Mapped[str] = mapped_column(String(100))
    contact_phone: Mapped[str] = mapped_column(String(12))
    link: Mapped[str] = mapped_column(String(300), default="")
    comment: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (CheckConstraint("role IN ('business','charity')", name="application_role_valid"),
                      CheckConstraint("legal_form IN ('ip','too','self','fund','other')", name="application_form_valid"),
                      CheckConstraint("status IN ('pending','approved','rejected')", name="application_status_valid"))


class LocationCheck(TimestampMixin, Base):
    """A bakery proves its address from the place itself; the operator decides."""
    __tablename__ = "location_checks"
    id: Mapped[int] = mapped_column(primary_key=True)
    bakery_id: Mapped[int] = mapped_column(ForeignKey("bakeries.id"), index=True)
    location_id: Mapped[int] = mapped_column(ForeignKey("bakery_locations.id"), index=True)
    address: Mapped[str] = mapped_column(String(250))
    city: Mapped[str] = mapped_column(String(100))
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    distance_m: Mapped[int] = mapped_column(Integer)
    accuracy_m: Mapped[int] = mapped_column(Integer)
    # Removed after the decision.
    photo: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (CheckConstraint("status IN ('pending','approved','rejected')", name="location_check_status_valid"),)


class SaveReview(TimestampMixin, Base):
    """One review per order, only after the pickup code proved that the buyer got the food."""
    __tablename__ = "save_reviews"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), unique=True)
    bakery_id: Mapped[int] = mapped_column(ForeignKey("bakeries.id"), index=True)
    buyer_id: Mapped[int] = mapped_column(ForeignKey("auth_users.id"), index=True)
    rating: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(String(500), default="")
    reply: Mapped[str] = mapped_column(String(500), default="")
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    hidden_reason: Mapped[str] = mapped_column(String(300), default="")
    __table_args__ = (CheckConstraint("rating BETWEEN 1 AND 5", name="review_rating_range"),)


class SaveComplaint(TimestampMixin, Base):
    __tablename__ = "save_complaints"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), unique=True)
    listing_id: Mapped[int] = mapped_column(ForeignKey("surplus_listings.id"), index=True)
    bakery_id: Mapped[int] = mapped_column(ForeignKey("bakeries.id"), index=True)
    buyer_id: Mapped[int] = mapped_column(ForeignKey("auth_users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    text: Mapped[str] = mapped_column(String(1000))
    # What the system itself knows about the order, frozen when the complaint is filed.
    facts_json: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)
    seller_reply: Mapped[str] = mapped_column(String(1000), default="")
    seller_replied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    __table_args__ = (CheckConstraint("kind IN ('expired','spoiled','allergen','wrong','not_given','other')", name="complaint_kind_valid"),
                      CheckConstraint("status IN ('open','confirmed','rejected')", name="complaint_status_valid"))


class ComplaintPhoto(TimestampMixin, Base):
    __tablename__ = "complaint_photos"
    id: Mapped[int] = mapped_column(primary_key=True)
    complaint_id: Mapped[int] = mapped_column(ForeignKey("save_complaints.id"), index=True)
    content: Mapped[bytes] = mapped_column(LargeBinary)


class ErrorEvent(TimestampMixin, Base):
    """Grouped failures without request bodies, emails or other personal data."""
    __tablename__ = "error_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(64), unique=True)
    source: Mapped[str] = mapped_column(String(10))
    kind: Mapped[str] = mapped_column(String(120))
    place: Mapped[str] = mapped_column(String(200))
    times: Mapped[int] = mapped_column(Integer, default=1)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
