"""Long calculations wait for each other, so one account cannot take the whole small server."""
from contextlib import contextmanager
from threading import BoundedSemaphore, Lock
from typing import Annotated

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import scoped_db

BUSY = "Сервер сейчас считает другие данные. Попробуйте снова через минуту."


class Queue:
    """`running` calculations at once; an owner may have `per_owner` of them running or waiting."""

    def __init__(self, running: int, per_owner: int, wait: float):
        self._places, self._per_owner, self._wait = BoundedSemaphore(running), per_owner, wait
        self._lock, self._owners = Lock(), {}

    @contextmanager
    def place(self, owner):
        with self._lock:
            if self._owners.get(owner, 0) >= self._per_owner:
                raise HTTPException(429, BUSY, headers={"Retry-After": "30"})
            self._owners[owner] = self._owners.get(owner, 0) + 1
        try:
            if not self._places.acquire(timeout=self._wait):
                raise HTTPException(503, BUSY, headers={"Retry-After": "30"})
            try:
                yield
            finally:
                self._places.release()
        finally:
            with self._lock:
                self._owners[owner] -= 1
                if not self._owners[owner]:
                    del self._owners[owner]


calculations = Queue(running=2, per_owner=4, wait=25)
# A decoded photo takes tens of megabytes, so pictures are opened one by one.
pictures = Queue(running=1, per_owner=8, wait=25)


def one_at_a_time(db: Annotated[Session, Depends(scoped_db)]):
    with calculations.place(db.info.get("bakery_id") or "demo"):
        yield
