"""Daily work of a bakery: correct the plan, tick what is baked, close the day, look at the week."""
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.orm import Session

from app.core.config import today_local
from app.core.heavy import one_at_a_time
from app.db.session import scoped_db
from app.schemas import Input
from app.services import day as service

router = APIRouter(prefix="/api/analysis", tags=["SaqtaFood Forecast"])
DB = Annotated[Session, Depends(scoped_db)]
Place = Annotated[int, Query(gt=0)]
Count = Annotated[int, Field(ge=0, le=1_000_000)]


class Decision(Input):
    date: date
    product_id: int = Field(gt=0)
    location_id: int = Field(gt=0)
    quantity: Count | None = None
    done: bool | None = None


class DayLine(Input):
    product_id: int = Field(gt=0)
    sold: Count
    produced: Count | None = None
    remaining: Count | None = None


class DayTotals(Input):
    date: date
    location_id: int = Field(gt=0)
    items: list[DayLine] = Field(min_length=1, max_length=300)


@router.get("/plans")
def plans(db: DB):
    return [service.decision_json(row) for row in service.decisions(db, today_local())]


@router.put("/plans")
def change_plan(payload: Decision, db: DB):
    return service.decide(db, payload)


@router.get("/day")
def day(db: DB, location_id: Place, date: date):
    return service.day_json(db, date, location_id)


@router.post("/day")
def close_day(payload: DayTotals, db: DB):
    return service.save_day(db, payload)


@router.get("/week", dependencies=[Depends(one_at_a_time)])
def week(db: DB, location_id: Place, end: date | None = None):
    return service.week_json(db, location_id, end)
