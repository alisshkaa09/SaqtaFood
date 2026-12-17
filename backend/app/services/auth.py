"""Password authentication without hardcoded credentials or client-owned tenant IDs."""
from datetime import timedelta
import hashlib
import hmac
import secrets
from threading import BoundedSemaphore

from fastapi import HTTPException
from sqlalchemy import delete, select, update

from app.core.config import aware, get_settings, now_utc
from app.models import ApplicationSettings, AuthSession, AuthUser, Bakery, PasswordResetToken


# One password check takes 16 MB of memory. Many at once would not fit on a small server.
_checks = BoundedSemaphore(4)
MAX_SESSIONS = 20


def scrypt(password: str, salt: str) -> str:
    with _checks:
        return hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1, dklen=32).hex()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    return f"scrypt$16384$8$1${salt}${scrypt(password, salt)}"


def check_password(password: str, encoded: str) -> bool:
    try:
        algorithm, n, r, p, salt, expected = encoded.split("$")
        if algorithm != "scrypt" or (n, r, p) != ("16384", "8", "1"):
            return False
        return hmac.compare_digest(scrypt(password, salt), expected)
    except (ValueError, TypeError):
        return False


# A random comparison secret is discarded immediately; this is not an account
# credential. Unknown-email requests perform the same single scrypt check.
DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


COMMON_PASSWORDS = {"qwertyuiop", "qwerty1234", "qwerty12345", "qwerty123456", "1q2w3e4r5t", "1q2w3e4r5t6y", "password12", "password123",
                    "password1234", "asdfghjkl1", "йцукенгшщз", "administrator", "saqtafood1", "saqtafood123"}


def require_strong_password(password: str, email: str):
    plain = password.casefold()
    if plain.isdigit() or len(set(plain)) < 4 or plain in COMMON_PASSWORDS or plain in {email, email.split("@")[0]}:
        raise HTTPException(422, "Этот пароль легко угадать. Придумайте другой: не только цифры и не ваш email.")


def replace_password(db, user, password: str, keep_session: int | None = None):
    """Every way to set a password ends here: old links and other sessions stop working."""
    require_strong_password(password, user.email)
    changed = db.execute(update(AuthUser).where(AuthUser.id == user.id, AuthUser.password_hash == user.password_hash)
                         .values(password_hash=hash_password(password)), execution_options={"synchronize_session": False}).rowcount
    if changed != 1:
        raise HTTPException(409, "Пароль только что изменили. Войдите снова.")
    db.execute(update(PasswordResetToken).where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
               .values(used_at=now_utc()), execution_options={"synchronize_session": False})
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != (keep_session or 0)),
               execution_options={"synchronize_session": False})
    db.refresh(user)


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_session(db, user):
    token = secrets.token_urlsafe(48)
    expires_at = now_utc() + timedelta(hours=get_settings().auth_session_hours)
    db.add(AuthSession(user_id=user.id, bakery_id=user.bakery_id, token_hash=token_digest(token), expires_at=expires_at))
    db.flush()
    old = list(db.scalars(select(AuthSession.id).where(AuthSession.user_id == user.id).order_by(AuthSession.id.desc()).offset(MAX_SESSIONS)))
    if old:
        db.execute(delete(AuthSession).where(AuthSession.id.in_(old)), execution_options={"synchronize_session": False})
    return token, expires_at


def live_session(db, header: str):
    if not header.startswith("Bearer ") or len(header) > 256:
        return None
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_digest(header[7:])))
    return session if session is not None and aware(session.expires_at) > now_utc() else None


def bind_request_scope(db, request):
    """Called once per request before data queries; the client never selects bakery_id."""
    path = request.url.path
    if path == "/api/health" or path in {"/api/auth/login", "/api/auth/register"}:
        return
    if get_settings().workspace_mode == "demo":
        owner = db.scalar(select(ApplicationSettings.bakery_id).where(ApplicationSettings.workspace_mode == "demo").order_by(ApplicationSettings.id))
        if owner is None:
            if db.scalar(select(ApplicationSettings.id).where(ApplicationSettings.workspace_mode == "real").limit(1)):
                raise HTTPException(401, "База содержит реальные организации. Требуется отдельное окружение WORKSPACE_MODE=real и вход в учётную запись.")
            raise HTTPException(409, "Демонстрационное пространство не инициализировано")
        db.info.update(bakery_id=owner, demo_access=True, include_test_data=request.headers.get("x-saqta-verification") == "include")
        return
    header = request.headers.get("authorization", "")
    if not header.startswith("Bearer ") or len(header) > 256:
        raise HTTPException(401, "Войдите в учётную запись организации", headers={"WWW-Authenticate": "Bearer"})
    session = live_session(db, header)
    if session is None:
        raise HTTPException(401, "Сессия недействительна или истекла. Войдите снова.", headers={"WWW-Authenticate": "Bearer"})
    source = db.scalar(select(ApplicationSettings.workspace_mode).where(ApplicationSettings.bakery_id == session.bakery_id))
    if source != "real":
        raise HTTPException(403, "Синтетическое пространство не доступно как реальная организация")
    db.info.update(bakery_id=session.bakery_id, user_id=session.user_id, auth_session_id=session.id, demo_access=False)


def organization_json(db):
    user = db.get(AuthUser, db.info.get("user_id")) if db.info.get("user_id") else None
    owner = db.get(Bakery, db.info["bakery_id"])
    return {"user": {"id": user.id, "email": user.email, "bakery_id": user.bakery_id, "role": user.role, "requested_role": user.requested_role} if user else None,
            "organization": {"id": owner.id, "name": owner.name}}


def authenticated_user(db, request):
    """Read an identity without binding tenant scope: only for explicit public-market queries."""
    header = request.headers.get("authorization", "")
    if not header.startswith("Bearer ") or len(header) > 256:
        raise HTTPException(401, "Войдите в аккаунт")
    session = live_session(db, header)
    if session is None:
        raise HTTPException(401, "Сессия недействительна или истекла. Войдите снова.")
    user = db.get(AuthUser, session.user_id)
    source = db.scalar(select(ApplicationSettings.workspace_mode).where(ApplicationSettings.bakery_id == user.bakery_id))
    if source != "real":
        raise HTTPException(403, "Нет доступа к рабочим данным")
    return user


def require_business(db):
    if db.info.get("demo_access"):
        return
    user = db.get(AuthUser, db.info.get("user_id"))
    if user is None or user.role != "business":
        raise HTTPException(403, "Публикация доступна после подтверждения бизнес-аккаунта")
