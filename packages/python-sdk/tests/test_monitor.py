import asyncio
import re
import unittest

from apexmonitor_sdk import ApexApiError, ApexNetworkError, RequestMonitor


class FakeClient:
    def __init__(self):
        self.calls = []
        self.fail_with = None

    def ingest(self, payload, idempotency_key=None):
        self.calls.append((payload["logs"], idempotency_key))
        if self.fail_with is not None:
            raise self.fail_with
        return {"accepted": len(payload["logs"])}


def monitor(client, **kw):
    kw.setdefault("on_error", lambda exc: None)
    return RequestMonitor(client, start_thread=False, **kw)


def entry(path):
    return {"method": "GET", "endpoint": path, "statusCode": 200, "latencyMs": 1, "timestamp": "2026-12-12T00:00:00.000Z"}


class Route:
    path_format = "/orders/{order_id}"


async def asgi_app(scope, receive, send):
    scope["route"] = Route()  # what Starlette's router does after matching
    await asyncio.sleep(0.01)
    await send({"type": "http.response.start", "status": 201, "headers": []})
    await send({"type": "http.response.body", "body": b"ok"})


def wsgi_app(environ, start_response):
    start_response("404 NOT FOUND", [("Content-Type", "text/plain")])
    return [b"missing"]


class RequestMonitorTest(unittest.TestCase):
    def test_asgi_records_route_pattern_status_latency_and_client(self):
        client = FakeClient()
        m = monitor(client)
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/orders/42",
            "headers": [(b"user-agent", b"py-test"), (b"x-forwarded-for", b"203.0.113.9, 10.0.0.1")],
            "client": ("127.0.0.1", 5000),
        }
        sent = []

        async def send(message):
            sent.append(message)

        asyncio.run(m.asgi(asgi_app)(scope, None, send))
        self.assertEqual(len(sent), 2)  # the response is passed through untouched
        m.flush()
        (logs, key), = client.calls
        self.assertTrue(key)
        self.assertEqual(logs[0]["endpoint"], "/orders/{order_id}")
        self.assertEqual(logs[0]["method"], "POST")
        self.assertEqual(logs[0]["statusCode"], 201)
        self.assertEqual(logs[0]["ip"], "203.0.113.9")
        self.assertEqual(logs[0]["userAgent"], "py-test")
        self.assertGreaterEqual(logs[0]["latencyMs"], 5)
        self.assertTrue(logs[0]["timestamp"].endswith("Z"))

    def test_asgi_middleware_class_and_non_http_passthrough(self):
        client = FakeClient()
        m = monitor(client)
        seen = []

        async def lifespan_app(scope, receive, send):
            seen.append(scope["type"])

        asyncio.run(m.asgi_middleware(lifespan_app)({"type": "lifespan"}, None, None))
        self.assertEqual(seen, ["lifespan"])
        self.assertEqual(m.pending, 0)

    def test_wsgi_records_after_the_body_is_sent(self):
        client = FakeClient()
        m = monitor(client)
        environ = {"REQUEST_METHOD": "GET", "PATH_INFO": "/nope", "REMOTE_ADDR": "198.51.100.4", "HTTP_USER_AGENT": "curl"}
        result = m.wsgi(wsgi_app)(environ, lambda status, headers, exc_info=None: None)
        self.assertEqual(list(result), [b"missing"])
        self.assertEqual(m.pending, 0)
        result.close()
        self.assertEqual(m.pending, 1)
        m.flush()
        log = client.calls[0][0][0]
        self.assertEqual((log["endpoint"], log["statusCode"], log["ip"]), ("/nope", 404, "198.51.100.4"))

    def test_ignore_rules_and_unsupported_methods(self):
        m = monitor(FakeClient(), ignore=["/health", re.compile(r"^/static/")])
        for method, path in [("GET", "/health"), ("GET", "/static/a.css"), ("HEAD", "/x"), ("GET", "/kept")]:
            environ = {"REQUEST_METHOD": method, "PATH_INFO": path}
            m.wsgi(wsgi_app)(environ, lambda *a: None).close()
        self.assertEqual(m.pending, 1)

    def test_batches_and_retry_with_same_idempotency_key(self):
        client = FakeClient()
        m = monitor(client, batch_size=2)
        for p in ["/a", "/b", "/c"]:
            m.record(entry(p))
        client.fail_with = ApexNetworkError("response lost")
        m.flush()
        self.assertEqual(m.pending, 3)
        m.record(entry("/d"))
        client.fail_with = None
        m.flush()
        paths = [[l["endpoint"] for l in logs] for logs, _ in client.calls]
        self.assertEqual(paths, [["/a", "/b"], ["/a", "/b"], ["/c", "/d"]])
        self.assertEqual(client.calls[0][1], client.calls[1][1])
        self.assertNotEqual(client.calls[1][1], client.calls[2][1])
        self.assertEqual(m.pending, 0)

    def test_invalid_batch_is_dropped_and_queue_is_capped(self):
        client = FakeClient()
        client.fail_with = ApexApiError(400, "bad", code="VALIDATION_ERROR")
        m = monitor(client, batch_size=5)
        m.record(entry("/bad"))
        m.flush()
        self.assertEqual(m.pending, 0)

        client.fail_with = ApexNetworkError("down")
        capped = monitor(client, batch_size=5, max_queue=10)
        for i in range(25):
            capped.record(entry(f"/{i}"))
        self.assertEqual(capped.pending, 10)

    def test_close_sends_the_rest_and_ignores_later_requests(self):
        client = FakeClient()
        m = RequestMonitor(client, flush_interval_s=60, on_error=lambda e: None)
        m.record(entry("/last"))
        m.close(timeout_s=2)
        m.record(entry("/after"))
        self.assertEqual([[l["endpoint"] for l in logs] for logs, _ in client.calls], [["/last"]])


if __name__ == "__main__":
    unittest.main()
