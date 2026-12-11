# apexmonitor-sdk

Official Python SDK for ApexMonitor.

## Install

```bash
pip install apexmonitor-sdk
```

## Monitor your API's requests

```python
from apexmonitor_sdk import ApexClient, RequestMonitor

monitor = RequestMonitor(ApexClient("https://api.your-apexmonitor.example", auth={"type": "apiKey", "key": API_KEY}), ignore=["/health"])

app.add_middleware(monitor.asgi_middleware)        # FastAPI / Starlette
app.wsgi_app = monitor.wsgi(app.wsgi_app)          # Flask
application = monitor.wsgi(get_wsgi_application())  # Django (wsgi.py)
```

Call `monitor.close()` on shutdown to send what is left.

- Endpoints use the matched route (`/orders/{order_id}` in FastAPI, `/orders/:id` in Flask) when the framework exposes it, else the path.
- Batches are sent from a background thread every 2 s (`flush_interval_s`) or when 200 are waiting (`batch_size`). Errors never reach your app (`on_error` to see them).
- While ApexMonitor is unreachable up to 10 000 requests (`max_queue`) wait and are retried with the same idempotency key; a batch refused as invalid is dropped.
- Only the standard library is used, besides `requests` (already a dependency of the client).

## Quick Start

```python
from apexmonitor_sdk import ApexClient

client = ApexClient(
    base_url="https://api.example.com",
    auth={"type": "bearer", "token": "YOUR_TOKEN"},
)

metrics = client.metrics_overview({"projectId": "proj_123"})
print(metrics)
```
