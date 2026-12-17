"""Error journal: repeated failures become one row with a counter. No request bodies, emails or messages are stored."""
import hashlib
import logging

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.core.config import get_settings, now_utc
from app.db import session as db_session
from app.models import ErrorEvent

log = logging.getLogger("saqta.errors")
# Anyone can report an error of the browser, so those never push out the errors of the server.
KEEP = {"server": 300, "browser": 100}


def record_error(source: str, kind: str, place: str) -> bool:
    """Returns True when this failure was not seen before. Never raises."""
    kind, place = kind[:120], place[:200]
    fingerprint = hashlib.sha256(f"{source}\0{kind}\0{place}".encode()).hexdigest()
    now = now_utc()
    try:
        with db_session.SessionLocal() as db:
            seen = update(ErrorEvent).where(ErrorEvent.fingerprint == fingerprint).values(times=ErrorEvent.times + 1, last_seen_at=now)
            if db.execute(seen).rowcount:
                db.commit()
                return False
            try:
                db.add(ErrorEvent(fingerprint=fingerprint, source=source, kind=kind, place=place, last_seen_at=now))
                db.commit()
            except IntegrityError:
                db.rollback()
                db.execute(seen)
                db.commit()
                return False
            old = list(db.scalars(select(ErrorEvent.id).where(ErrorEvent.source == source).order_by(ErrorEvent.last_seen_at.desc()).offset(KEEP.get(source, 100))))
            if old:
                db.execute(delete(ErrorEvent).where(ErrorEvent.id.in_(old)))
                db.commit()
            return True
    except SQLAlchemyError:
        log.warning("error journal is unavailable")
        return False


def report_server_error(exc: Exception, method: str, path: str):
    log.exception("unhandled error in %s %s", method, path, exc_info=exc)
    place = f"{method} {path}"
    if record_error("server", type(exc).__name__, place):
        settings = get_settings()
        if settings.operator_email:
            from app.services.mailer import send_email
            send_email(settings.operator_email, "SaqtaFood: новая ошибка на сервере",
                       f"{type(exc).__name__} в {place}\nПодробности: {settings.public_url.rstrip('/')}/admin\n")
