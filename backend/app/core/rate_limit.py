"""Bounded process-local rate limits; keys never retain request identifiers."""

from collections import deque
import hashlib
import ipaddress
import math
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request

from app.core.config import get_settings


class RateLimiter:
    def __init__(self, clock=monotonic):
        self._clock = clock
        self._lock = Lock()
        self._buckets: dict[str, tuple[deque, float]] = {}

    def reset(self):
        with self._lock:
            self._buckets.clear()

    def check(self, scope: str, identifier: str, *, limit: int, window: int):
        settings = get_settings()
        if not settings.rate_limit_enabled:
            return
        key = hashlib.sha256(f"{scope}\0{identifier}".encode()).hexdigest()
        with self._lock:
            now = self._clock()
            # Prune on every check so inactive keys cannot accumulate indefinitely.
            for stale in [key for key, (_, expires) in self._buckets.items() if expires <= now]:
                del self._buckets[stale]
            bucket = self._buckets.get(key)
            if bucket is None:
                if len(self._buckets) >= settings.rate_limit_max_keys:
                    # Forget the oldest visitor instead of refusing everybody who comes next.
                    del self._buckets[min(self._buckets, key=lambda name: self._buckets[name][1])]
                attempts = deque()
            else:
                attempts = bucket[0]
            while attempts and attempts[0] <= now - window:
                attempts.popleft()
            if len(attempts) >= limit:
                self._reject(math.ceil(attempts[0] + window - now))
            attempts.append(now)
            self._buckets[key] = (attempts, now + window)

    def refund(self, scope: str, identifier: str):
        """Take back the latest attempt: the right password is not a guess."""
        key = hashlib.sha256(f"{scope}\0{identifier}".encode()).hexdigest()
        with self._lock:
            bucket = self._buckets.get(key)
            if bucket and bucket[0]:
                bucket[0].pop()

    @staticmethod
    def _reject(retry_after):
        raise HTTPException(
            429,
            "Слишком много попыток. Повторите позже.",
            headers={"Retry-After": str(max(1, retry_after))},
        )


class KnownDevices:
    """Addresses that already entered an account with the right password."""

    def __init__(self, size=5000):
        self._lock, self._size, self._keys = Lock(), size, {}

    @staticmethod
    def _key(email, peer):
        return hashlib.sha256(f"{email}\0{peer}".encode()).hexdigest()

    def add(self, email, peer):
        with self._lock:
            key = self._key(email, peer)
            self._keys.pop(key, None)
            self._keys[key] = True
            while len(self._keys) > self._size:
                del self._keys[next(iter(self._keys))]

    def knows(self, email, peer):
        with self._lock:
            return self._key(email, peer) in self._keys

    def reset(self):
        with self._lock:
            self._keys.clear()


limiter = RateLimiter()
known_devices = KnownDevices()


def peer_key(request: Request) -> str:
    # Behind a hosting proxy every visitor shares one transport peer, so the limits would be
    # shared too. Only the header named in the settings is used; X-Forwarded-For is spoofable.
    header = get_settings().client_ip_header
    if header:
        try:
            address = ipaddress.ip_address(request.headers.get(header, "").strip())
            # One IPv6 customer owns a whole /64 network and could change addresses for every request.
            return str(ipaddress.ip_network((address, 64), strict=False)) if address.version == 6 else str(address)
        except ValueError:
            pass
    return request.client.host if request.client else "unknown"


async def limit_login(request: Request):
    settings = get_settings()
    limiter.check("login-ip", peer_key(request), limit=settings.login_max_attempts, window=settings.login_window_seconds)
    try:
        body = await request.json()
    except (ValueError, RecursionError):
        return
    email = body.get("email") if isinstance(body, dict) else None
    if isinstance(email, str):
        email = email.strip().casefold()
        # Strangers who guess the password of somebody else do not lock the owner out of the usual place.
        if len(email) <= 254 and not known_devices.knows(email, peer_key(request)):
            # Wider than the limit of one address, so a stranger cannot lock the owner out from a single computer.
            limiter.check("login-email", email, limit=settings.login_max_attempts * 3, window=settings.login_window_seconds)


def login_succeeded(request: Request, email: str):
    limiter.refund("login-ip", peer_key(request))
    limiter.refund("login-email", email)
    known_devices.add(email, peer_key(request))


def limit_register(request: Request):
    settings = get_settings()
    limiter.check("register-ip", peer_key(request), limit=settings.register_max_attempts, window=settings.register_window_seconds)
