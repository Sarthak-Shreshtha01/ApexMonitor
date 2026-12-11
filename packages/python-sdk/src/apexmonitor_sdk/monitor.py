"""Records every HTTP request your app handles and sends them to ApexMonitor in batches.

FastAPI / Starlette (ASGI)::

    from apexmonitor_sdk import ApexClient, RequestMonitor

    monitor = RequestMonitor(ApexClient(base_url, auth={"type": "apiKey", "key": API_KEY}), ignore=["/health"])
    app.add_middleware(monitor.asgi_middleware)

Flask / Django (WSGI)::

    app.wsgi_app = monitor.wsgi(app.wsgi_app)          # Flask
    application = monitor.wsgi(get_wsgi_application())  # Django

Recording costs a timer and a list append; batches are sent from a background thread and
errors never reach your app. A failed batch is retried with the same idempotency key, so a
batch that did arrive is stored once. Call ``monitor.close()`` on shutdown to send what is left.
"""
from __future__ import annotations

import logging
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Iterable, Optional, Pattern, Sequence, Union

from .errors import ApexApiError

log = logging.getLogger("apexmonitor")

METHODS = {"GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"}
API_MAX_BATCH = 500

IgnoreRule = Union[str, Pattern[str]]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class RequestMonitor:
    def __init__(
        self,
        client: Any,
        flush_interval_s: float = 2.0,
        batch_size: int = 200,
        max_queue: int = 10_000,
        ignore: Sequence[IgnoreRule] = (),
        on_error: Optional[Callable[[BaseException], None]] = None,
        start_thread: bool = True,
    ):
        self._client = client
        self._flush_interval_s = flush_interval_s
        self._batch_size = max(1, min(batch_size, API_MAX_BATCH))
        self._max_queue = max(self._batch_size, max_queue)
        self._ignore = list(ignore)
        self._on_error = on_error or self._warn_every_minute
        self._last_warning = 0.0
        self._queue: list[dict[str, Any]] = []
        self._lock = threading.Lock()
        self._send_lock = threading.Lock()
        self._retry: Optional[tuple[str, int, dict[str, Any]]] = None  # (key, size, first entry)
        self._closed = False
        self._wake = threading.Event()
        self._thread: Optional[threading.Thread] = None
        if start_thread:
            self._thread = threading.Thread(target=self._run, name="apexmonitor-flush", daemon=True)
            self._thread.start()

    # ------------------------------------------------------------------ recording

    @property
    def pending(self) -> int:
        with self._lock:
            return len(self._queue)

    def record(self, entry: dict[str, Any]) -> None:
        """Records a request you measured yourself (wire format of POST /api/v1/ingest)."""
        if self._closed or str(entry.get("method", "")).upper() not in METHODS:
            return
        with self._lock:
            self._queue.append(entry)
            if len(self._queue) > self._max_queue:
                del self._queue[: len(self._queue) - self._max_queue]
            full = len(self._queue) >= self._batch_size
        if full:
            self._wake.set()

    def _ignored(self, path: str) -> bool:
        for rule in self._ignore:
            if isinstance(rule, str):
                if rule == path:
                    return True
            elif rule.search(path):
                return True
        return False

    def _observe(self, method: str, endpoint: str, path: str, status: int, started: float, started_at: str, ip: Optional[str], user_agent: Optional[str]) -> None:
        try:
            if self._ignored(endpoint) or self._ignored(path):
                return
            entry: dict[str, Any] = {
                "method": method.upper(),
                "endpoint": (endpoint or "/")[:512],
                "statusCode": int(status),
                "latencyMs": (time.perf_counter() - started) * 1000,
                "timestamp": started_at,
            }
            if ip:
                entry["ip"] = ip[:64]
            if user_agent:
                entry["userAgent"] = user_agent[:512]
            self.record(entry)
        except Exception as exc:  # never break the app
            self._on_error(exc)

    # ------------------------------------------------------------------ sending

    def flush(self) -> None:
        """Sends everything waiting now (blocks until done or a batch fails)."""
        with self._send_lock:
            while True:
                with self._lock:
                    if not self._queue:
                        return
                    same = self._retry is not None and self._queue[0] is self._retry[2] and len(self._queue) >= self._retry[1]
                    size = self._retry[1] if same else min(self._batch_size, len(self._queue))
                    key = self._retry[0] if same else str(uuid.uuid4())
                    batch = self._queue[:size]
                try:
                    self._client.ingest({"logs": batch}, idempotency_key=key)
                except Exception as exc:
                    status = getattr(exc, "status", None)
                    # A 4xx other than 429 will fail the same way again: drop it.
                    drop = isinstance(exc, ApexApiError) and status is not None and 400 <= status < 500 and status != 429
                    with self._lock:
                        if drop:
                            self._remove_head(batch)
                            self._retry = None
                        else:
                            self._retry = (key, len(batch), batch[0])
                    self._on_error(exc)
                    return
                with self._lock:
                    self._remove_head(batch)
                    self._retry = None

    def _remove_head(self, batch: list[dict[str, Any]]) -> None:
        # The queue may have dropped its oldest entries meanwhile; remove only what is still there.
        if self._queue and self._queue[0] is batch[0]:
            del self._queue[: len(batch)]

    def close(self, timeout_s: float = 10.0) -> None:
        """Stops the background thread and sends what is left. Call it on shutdown."""
        self._closed = True
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout_s)
        self.flush()

    def _run(self) -> None:
        while not self._closed:
            self._wake.wait(self._flush_interval_s)
            self._wake.clear()
            try:
                self.flush()
            except Exception as exc:  # pragma: no cover - flush already contains errors
                self._on_error(exc)

    def _warn_every_minute(self, exc: BaseException) -> None:
        if time.monotonic() - self._last_warning < 60:
            return
        self._last_warning = time.monotonic()
        log.warning("apexmonitor: could not send request data: %s", exc)

    # ------------------------------------------------------------------ ASGI

    @property
    def asgi_middleware(self) -> Callable[..., Any]:
        """A middleware class for ``app.add_middleware(...)`` (FastAPI, Starlette)."""
        monitor = self

        class ApexMonitorMiddleware:
            def __init__(self, app: Any):
                self.app = app

            async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
                await monitor.asgi(self.app)(scope, receive, send)

        return ApexMonitorMiddleware

    def asgi(self, app: Any) -> Callable[..., Any]:
        """Wraps an ASGI app."""

        async def wrapped(scope: dict[str, Any], receive: Any, send: Any) -> None:
            if scope.get("type") != "http":
                await app(scope, receive, send)
                return
            started = time.perf_counter()
            started_at = _now_iso()
            status = {"code": 500}

            async def capture(message: dict[str, Any]) -> None:
                if message.get("type") == "http.response.start":
                    status["code"] = int(message.get("status", 500))
                await send(message)

            try:
                await app(scope, receive, capture)
            finally:
                headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers") or []}
                client = scope.get("client")
                ip = (headers.get("x-forwarded-for", "").split(",")[0].strip()) or (client[0] if client else None)
                path = scope.get("path") or "/"
                self._observe(scope.get("method", "GET"), _asgi_endpoint(scope), path, status["code"], started, started_at, ip, headers.get("user-agent"))

        return wrapped

    # ------------------------------------------------------------------ WSGI

    def wsgi(self, app: Callable[..., Iterable[bytes]]) -> Callable[..., Iterable[bytes]]:
        """Wraps a WSGI app (Flask's ``app.wsgi_app``, Django's ``get_wsgi_application()``)."""

        def wrapped(environ: dict[str, Any], start_response: Callable[..., Any]) -> Iterable[bytes]:
            started = time.perf_counter()
            started_at = _now_iso()
            status = {"code": 500}

            def capture(status_line: str, headers: Any, exc_info: Any = None) -> Any:
                try:
                    status["code"] = int(status_line.split(" ", 1)[0])
                except ValueError:
                    pass
                return start_response(status_line, headers, exc_info) if exc_info else start_response(status_line, headers)

            def done() -> None:
                path = environ.get("PATH_INFO") or "/"
                endpoint = _wsgi_endpoint(environ) or path
                ip = (environ.get("HTTP_X_FORWARDED_FOR", "").split(",")[0].strip()) or environ.get("REMOTE_ADDR")
                self._observe(environ.get("REQUEST_METHOD", "GET"), endpoint, path, status["code"], started, started_at, ip, environ.get("HTTP_USER_AGENT"))

            try:
                result = app(environ, capture)
            except BaseException:
                done()
                raise
            return _ClosingIterable(result, done)

        return wrapped


class _ClosingIterable:
    """Measures until the body has been sent (WSGI calls close() at the end)."""

    def __init__(self, inner: Iterable[bytes], on_close: Callable[[], None]):
        self._inner = inner
        self._on_close = on_close

    def __iter__(self):
        return iter(self._inner)

    def close(self) -> None:
        try:
            close = getattr(self._inner, "close", None)
            if close is not None:
                close()
        finally:
            self._on_close()


def _asgi_endpoint(scope: dict[str, Any]) -> str:
    # Starlette/FastAPI put the matched route in the scope: /orders/{order_id} instead of /orders/42.
    route = scope.get("route")
    path_format = getattr(route, "path_format", None) or getattr(route, "path", None)
    if isinstance(path_format, str) and path_format:
        return f"{scope.get('root_path', '')}{path_format}"
    return scope.get("path") or "/"


_FLASK_CONVERTER = re.compile(r"<(?:[^:<>]+:)?([^<>]+)>")


def _wsgi_endpoint(environ: dict[str, Any]) -> Optional[str]:
    # Flask stores the matched rule on the request after routing; Werkzeug keeps the request in the environ.
    request = environ.get("werkzeug.request")
    rule = getattr(getattr(request, "url_rule", None), "rule", None)
    if isinstance(rule, str):
        return _FLASK_CONVERTER.sub(r":\1", rule)
    return None
