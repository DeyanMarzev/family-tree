"""Slow down password guessing.

Failed logins are counted in memory (the server runs as one process, and a
restart forgetting the counts is fine) per address + username, and per
address. Over the limit, logins from there are refused for a while without
even checking the password.
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque

from fastapi import Request

from config import settings

_LOOPBACK = {"127.0.0.1", "::1", "localhost"}


def client_ip(request: Request) -> str:
    """The visitor's address. Behind the Cloudflare tunnel every request comes
    from localhost, and Cloudflare puts the real address in CF-Connecting-IP.
    That header is only trusted on requests that came through localhost."""
    host = request.client.host if request.client else "unknown"
    if host in _LOOPBACK:
        forwarded = request.headers.get("cf-connecting-ip", "").strip()
        if forwarded:
            return forwarded
    return host


class LoginLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._fails: dict[tuple, deque] = defaultdict(deque)

    def _window(self) -> float:
        return settings.LOGIN_LOCKOUT_MINUTES * 60

    def _prune(self, key: tuple, now: float) -> deque:
        q = self._fails[key]
        while q and q[0] <= now - self._window():
            q.popleft()
        if not q:
            del self._fails[key]
            return deque()
        return q

    def retry_after(self, ip: str, username: str) -> int:
        """Seconds until a login may be tried again; 0 = go ahead."""
        now = time.monotonic()
        with self._lock:
            waits = []
            for key, limit in (
                (("user", ip, username.lower()), settings.LOGIN_MAX_FAILURES),
                (("ip", ip), settings.LOGIN_MAX_FAILURES_PER_IP),
            ):
                q = self._prune(key, now)
                if len(q) >= limit:
                    waits.append(q[-limit] + self._window() - now)
            return max(1, int(max(waits)) + 1) if waits else 0

    def record_failure(self, ip: str, username: str) -> None:
        now = time.monotonic()
        with self._lock:
            self._fails[("user", ip, username.lower())].append(now)
            self._fails[("ip", ip)].append(now)

    def record_success(self, ip: str, username: str) -> None:
        with self._lock:
            self._fails.pop(("user", ip, username.lower()), None)

    def reset(self) -> None:
        with self._lock:
            self._fails.clear()


limiter = LoginLimiter()
