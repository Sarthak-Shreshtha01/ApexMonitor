# @apexmonitor/sdk

Official TypeScript SDK for ApexMonitor.

## Install

```bash
npm install @apexmonitor/sdk
```

## Monitor your API's requests

Add one middleware and every request your server handles shows up in ApexMonitor (Live Traffic, Overview, Logs, alerts):

```ts
import express from 'express';
import { ApexClient, createRequestMonitor } from '@apexmonitor/sdk';

const apex = new ApexClient({ baseUrl: 'https://api.your-apexmonitor.example', auth: { type: 'apiKey', key: process.env.APEX_API_KEY! } });
const monitor = createRequestMonitor(apex, { ignore: ['/health'] });

const app = express();
app.use(monitor.middleware); // before your routes
process.on('SIGTERM', () => void monitor.close()); // send what is left
```

Plain Node: `http.createServer(monitor.wrap(handler))`. Anything else: `monitor.record({ method, endpoint, statusCode, latencyMs, timestamp })`.

- Endpoints are named by the Express route (`/orders/:id`), so ids don't split one endpoint into thousands.
- Requests are sent in batches every 2 s (`flushIntervalMs`) or when 200 are waiting (`batchSize`), in the background. Errors never reach your app.
- If ApexMonitor is unreachable, up to 10 000 requests (`maxQueue`) wait and are retried with the same idempotency key, so nothing is stored twice; the oldest are dropped beyond that. A batch the API refuses as invalid is dropped.
- `HEAD` requests are not recorded (the API doesn't accept them).

## Quick Start

```ts
import { ApexClient } from '@apexmonitor/sdk';

const client = new ApexClient({
  baseUrl: 'https://api.example.com',
  auth: { type: 'bearer', token: process.env.APEX_TOKEN! },
});

const overview = await client.metrics.overview({ projectId: 'proj_123' });
console.log(overview);
```

## Auth Modes

- bearer
- apiKey
- rumKey
- custom headers

## Error Handling

```ts
import { ApexApiError } from '@apexmonitor/sdk';

try {
  await client.logs.list({ projectId: 'proj_123' });
} catch (error) {
  if (error instanceof ApexApiError) {
    console.error(error.code, error.requestId);
  }
}
```
