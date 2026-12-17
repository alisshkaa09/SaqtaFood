"""First line of defence for every request: body size, request rate and safe response headers."""
import re
from collections import Counter
from contextlib import contextmanager
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from starlette.datastructures import MutableHeaders

from app.core.config import get_settings
from app.core.rate_limit import peer_key
from app.db.session import get_db

MB = 1024 * 1024
TOO_LARGE = "Слишком большой запрос. Уменьшите файл и попробуйте снова."
NO_SESSION = "Сессия недействительна или истекла. Войдите снова."
WRONG_FORM = "Неверный формат файла или формы."
TOO_OFTEN = "Слишком много запросов. Подождите минуту и попробуйте снова."
WINDOW = 60
HEADERS = {"X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
           "Strict-Transport-Security": "max-age=31536000"}


def body_limit(path: str) -> int:
    """The body is read before anyone is identified, so only upload addresses may receive files."""
    if path.startswith("/api/market/orders/") and path.endswith("/complaint"):
        return 42 * MB  # four photos of 10 MB
    if (path.startswith("/api/market/listings/") and path.endswith("/photo")) or (path.startswith("/api/places/") and path.endswith("/check")):
        return 11 * MB
    if path.startswith("/api/imports/") or path in {"/api/import", "/api/analysis/profile/inspect"}:
        return 3 * MB
    if path.startswith("/api/billing/tiptop/"):
        return 64_000
    return MB


def plain_form(content_type: str) -> bool:
    """A form may name any alphabet for its fields, and some of them take minutes to read. Browsers name none."""
    if not content_type.strip().lower().startswith("multipart/"):
        return True
    return not re.search(r"charset", re.sub(r';\s*charset="?utf-8"?\s*(?=;|$)', "", content_type, count=1, flags=re.IGNORECASE), re.IGNORECASE)


def has_session(app, header: str) -> bool:
    from app.services.auth import live_session
    with contextmanager(app.dependency_overrides.get(get_db, get_db))() as db:
        return live_session(db, header) is not None


class Traffic:
    """One counter per visitor and minute. Far above normal use: many people can share one mobile address."""

    def __init__(self, clock=monotonic):
        self._clock, self._lock = clock, Lock()
        self._window, self._counts = 0, {}

    def reset(self):
        with self._lock:
            self._counts.clear()

    def allow(self, visitor: str, limit: int) -> bool:
        with self._lock:
            window = int(self._clock() // WINDOW)
            if window != self._window:
                self._window, self._counts = window, {}
            self._counts[visitor] = count = self._counts.get(visitor, 0) + 1
            return count <= limit


traffic = Traffic()
# Files being received right now, by visitor.
uploads = Counter()
MAX_UPLOADS = 4


class Guard:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request, path, settings = Request(scope), scope["path"], get_settings()

        async def safe_send(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in HEADERS.items():
                    headers.setdefault(name, value)
                # Answers may hold personal data: browsers and proxies keep nothing unless a route says otherwise.
                headers.setdefault("Cache-Control", "no-store")
            await send(message)

        async def refuse(status, detail, **headers):
            await JSONResponse({"detail": detail}, status_code=status, headers=headers)(scope, receive, safe_send)

        if settings.rate_limit_enabled and path != "/api/health/live" and not traffic.allow(peer_key(request), settings.requests_per_minute):
            return await refuse(429, TOO_OFTEN, **{"Retry-After": str(WINDOW)})
        limit = body_limit(path)
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > limit:
            return await refuse(413, TOO_LARGE)
        if not plain_form(request.headers.get("content-type", "")):
            return await refuse(415, WRONG_FORM)
        received, uploading = 0, limit > MB and scope["method"] not in {"GET", "HEAD", "OPTIONS"}

        async def counted_receive():
            # A sender may leave the length out or lie about it.
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(413, TOO_LARGE)
            return message

        if not uploading:
            return await self.app(scope, counted_receive, safe_send)
        # A file is received only from a person who is signed in.
        if settings.workspace_mode != "demo" and not await run_in_threadpool(has_session, scope["app"], request.headers.get("authorization", "")):
            return await refuse(401, NO_SESSION)
        visitor = peer_key(request)
        if uploads[visitor] >= MAX_UPLOADS:
            return await refuse(429, TOO_OFTEN, **{"Retry-After": "10"})
        uploads[visitor] += 1
        try:
            await self.app(scope, counted_receive, safe_send)
        finally:
            uploads[visitor] -= 1
            if not uploads[visitor]:
                del uploads[visitor]
