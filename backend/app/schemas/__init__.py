from datetime import date as Date, datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


# Invisible characters: they can break letters and tables, or show a name backwards.
HIDDEN = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]")
SECRETS = {"password", "current_password", "token"}
# Everything that is shown as a name or a title stays on one line.
ONE_LINE = {"name", "bakery_name", "location_name", "customer_name", "legal_name", "contact_name", "payer_name", "city", "address", "category", "unit"}
DEMO_DOMAIN = "@demo.saqta.test"


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @field_validator("*", mode="before")
    @classmethod
    def visible_text(cls, value, info):
        if not isinstance(value, str) or info.field_name in SECRETS:
            return value
        value = HIDDEN.sub("", value.replace("\r\n", "\n"))
        return " ".join(value.split()) if info.field_name in ONE_LINE else value


def clean_email(value: str) -> str:
    """One ordinary address: no lists, names in brackets or characters that mail headers treat specially."""
    value = value.strip().casefold()
    if not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+", value):
        raise ValueError("Укажите корректный email")
    return value


class ProductCreate(Input):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=60)
    unit: str = Field(default="шт.", min_length=1, max_length=20)
    price_kzt: int = Field(ge=0, le=10_000_000)
    cost_kzt: int | None = Field(default=None, ge=0, le=10_000_000)
    weight_grams: int = Field(default=0, ge=0, le=100_000)
    is_active: bool = True
    is_test_data: bool = False


class ProductPatch(Input):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: str | None = Field(default=None, min_length=1, max_length=60)
    unit: str | None = Field(default=None, min_length=1, max_length=20)
    price_kzt: int | None = Field(default=None, ge=0, le=10_000_000)
    cost_kzt: int | None = Field(default=None, ge=0, le=10_000_000)
    weight_grams: int | None = Field(default=None, ge=0, le=100_000)
    is_active: bool | None = None


class RecordCreate(Input):
    kind: Literal["production", "sales", "waste"]
    product_id: int = Field(gt=0)
    location_id: int = Field(gt=0)
    date: Date
    quantity: int = Field(gt=0, le=1_000_000)
    reason: str = Field(default="", max_length=250)
    unit_price_kzt: int | None = Field(default=None, ge=0, le=10_000_000)

    @model_validator(mode="after")
    def waste_reason(self):
        if self.kind == "waste" and not self.reason:
            raise ValueError("Укажите причину списания")
        return self


class RecordPatch(Input):
    date: Date | None = None
    quantity: int | None = Field(default=None, gt=0, le=1_000_000)
    reason: str | None = Field(default=None, min_length=1, max_length=250)
    unit_price_kzt: int | None = Field(default=None, ge=0, le=10_000_000)


class ForecastRequest(Input):
    product_id: int = Field(gt=0)
    location_id: int = Field(gt=0)
    target_date: Date
    horizon_days: int = Field(default=1, ge=1, le=14)


# Major food allergens (gluten cereals, crustaceans, eggs, fish, peanuts, soy, milk, tree nuts,
# celery, mustard, sesame, sulphites, lupin, molluscs). Codes are stable API values.
Allergen = Literal["gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "milk", "nuts",
                   "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs"]


def unique_allergens(value):
    return None if value is None else sorted(set(value))


class ListingCreate(Input):
    product_id: int = Field(gt=0)
    location_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=100_000)
    discounted_price_kzt: int = Field(ge=0, le=10_000_000)
    terms: Literal["discounted", "free", "negotiated"] = "discounted"
    bulk_available: bool = False
    expires_at: datetime | None = None
    pickup_start: datetime
    pickup_deadline: datetime
    description: str = Field(default="", max_length=1000)
    ingredients: str = Field(default="", max_length=500)
    allergens: list[Allergen] | None = Field(default=None, max_length=14)

    @field_validator("allergens")
    @classmethod
    def dedupe_allergens(cls, value):
        return unique_allergens(value)


class ListingPatch(Input):
    quantity: int | None = Field(default=None, gt=0, le=100_000)
    discounted_price_kzt: int | None = Field(default=None, ge=0, le=10_000_000)
    pickup_start: datetime | None = None
    pickup_deadline: datetime | None = None
    status: Literal["active", "inactive"] | None = None
    description: str | None = Field(default=None, max_length=1000)
    ingredients: str | None = Field(default=None, max_length=500)
    allergens: list[Allergen] | None = Field(default=None, max_length=14)

    @field_validator("allergens")
    @classmethod
    def dedupe_allergens(cls, value):
        return unique_allergens(value)


class OrderLine(Input):
    listing_id: int = Field(gt=0)
    quantity: int = Field(gt=0, le=100_000)


class PickupRequest(Input):
    pickup_code: str = Field(pattern=r"^[0-9]{6}$", strict=True)


class ConsentInput(Input):
    consent: bool = Field(strict=True)

    @field_validator("consent")
    @classmethod
    def explicit_consent(cls, value):
        if value is not True:
            raise ValueError("Подтвердите согласие на обработку персональных данных")
        return value


class ContactConsent(ConsentInput):
    customer_phone: str = Field(max_length=40)

    @field_validator("customer_phone")
    @classmethod
    def kazakhstan_phone(cls, value):
        message = "Укажите телефон Казахстана в формате +7XXXXXXXXXX"
        if not re.fullmatch(r"\+?[0-9 ()-]+", value):
            raise ValueError(message)
        digits = re.sub(r"[^0-9]", "", value)
        if len(digits) == 10:
            digits = "7" + digits
        elif len(digits) == 11 and digits.startswith("8"):
            digits = "7" + digits[1:]
        if not re.fullmatch(r"7[67][0-9]{9}", digits):
            raise ValueError(message)
        return "+" + digits

class OrderCreate(ContactConsent):
    customer_name: str = Field(min_length=1, max_length=100)
    items: list[OrderLine] = Field(min_length=1, max_length=20)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=100, pattern=r"^[A-Za-z0-9_.:-]+$")

    @model_validator(mode="after")
    def unique_lines(self):
        if len({line.listing_id for line in self.items}) != len(self.items):
            raise ValueError("Объедините одинаковые предложения в одну строку")
        return self


class SettingsPatch(Input):
    bakery_name: str | None = Field(default=None, min_length=1, max_length=120)
    city: str | None = Field(default=None, min_length=1, max_length=100)
    safety_buffer_percent: int | None = Field(default=None, ge=0, le=100)


class BakeryPatch(Input):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    city: str | None = Field(default=None, min_length=1, max_length=100)


class ResetRequest(Input):
    confirm: Literal["RESET SAQTA DEMO", "RESET SaqtaFood DEMO"]


class EconomicsInput(Input):
    subscription_kzt: int = Field(default=30000, ge=0, le=1_000_000_000)
    hosting_kzt: int = Field(default=3000, ge=0, le=1_000_000_000)
    computation_kzt: int = Field(default=2000, ge=0, le=1_000_000_000)
    support_kzt: int = Field(default=3000, ge=0, le=1_000_000_000)
    misc_kzt: int = Field(default=1000, ge=0, le=1_000_000_000)
    cac_kzt: int = Field(default=40000, ge=0, le=1_000_000_000)
    lifetime_months: int = Field(default=12, ge=0, le=1200)
    revenue_target_kzt: int = Field(default=300000, ge=0, le=1_000_000_000_000)
    locations: int = Field(default=10, ge=0, le=1_000_000)
