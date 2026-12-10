// No React here: the browser tests run these snippets for real.

export type Snippet = 'curl' | 'Node (Express)' | 'Python';
export const SNIPPETS: Snippet[] = ['curl', 'Node (Express)', 'Python'];

/** Copy-paste examples, filled in with the API URL and the key. They follow the ingest wire contract. */
export function ingestSnippet(kind: Snippet, apiUrl: string, key: string): string {
  if (kind === 'curl') {
    return `curl -X POST ${apiUrl}/api/v1/ingest \\
  -H "x-api-key: ${key}" \\
  -H "content-type: application/json" \\
  -d "{\\"logs\\":[{\\"method\\":\\"GET\\",\\"endpoint\\":\\"/hello\\",\\"statusCode\\":200,\\"latencyMs\\":12,\\"timestamp\\":\\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\\"}]}"`;
  }
  if (kind === 'Node (Express)') {
    return `import { ApexClient } from '@apexmonitor/sdk';

const apex = new ApexClient({
  baseUrl: '${apiUrl}',
  auth: { type: 'apiKey', key: '${key}' }, // better: process.env.APEX_API_KEY
});
const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']);

// Records every request after it finishes. Sends one request per batch: fine to start,
// collect and send up to 500 at a time under real load.
app.use((req, res, next) => {
  const started = performance.now();
  res.on('finish', () => {
    if (!METHODS.has(req.method)) return;
    apex.ingest.batch({
      logs: [{
        method: req.method,
        endpoint: req.route?.path ?? req.path, // route pattern keeps /users/:id as one endpoint
        statusCode: res.statusCode,
        latencyMs: Math.round(performance.now() - started),
        ip: req.ip ?? '0.0.0.0',
        userAgent: req.get('user-agent') ?? '',
        timestamp: new Date().toISOString(),
      }],
    }).catch(() => {}); // never let monitoring break a request
  });
  next();
});`;
  }
  return `from datetime import datetime, timezone
from apexmonitor_sdk import ApexClient

apex = ApexClient(
    base_url="${apiUrl}",
    auth={"type": "apiKey", "key": "${key}"},  # better: os.environ["APEX_API_KEY"]
)

apex.ingest({
    "logs": [{
        "method": "GET",
        "endpoint": "/hello",
        "statusCode": 200,
        "latencyMs": 12,
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }]
})`;
}
