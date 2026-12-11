import { newIdempotencyKey, type ApexClient } from './client.js';
import type { RequestOptions } from './types.js';

/** The parts of Node's `http.IncomingMessage` the monitor reads (Express and Connect requests fit). */
export interface MonitoredRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string } | null;
}

/** The parts of Node's `http.ServerResponse` the monitor reads. */
export interface MonitoredResponse {
  statusCode: number;
  once(event: 'finish', listener: () => void): unknown;
}

type IncomingMessage = MonitoredRequest;
type ServerResponse = MonitoredResponse;

/** One request, in the wire format of `POST /api/v1/ingest`. */
export interface RequestRecord {
  method: string;
  endpoint: string;
  statusCode: number;
  latencyMs: number;
  timestamp: string;
  ip?: string;
  userAgent?: string;
  tags?: string[];
}

export interface RequestMonitorOptions {
  /** Send a batch at least this often (ms). Default 2000. */
  flushIntervalMs?: number;
  /** Send as soon as this many requests are waiting (the API accepts at most 500). Default 200. */
  batchSize?: number;
  /** Keep at most this many unsent requests while the API is unreachable; the oldest are dropped. Default 10 000. */
  maxQueue?: number;
  /** Paths not to record, e.g. health checks. Strings match exactly; regular expressions are tested. */
  ignore?: Array<string | RegExp>;
  /** Override how a request's endpoint is named. Default: the framework's route pattern if known, else the path. */
  endpointOf?: (req: IncomingMessage) => string;
  /** Called when a batch cannot be sent (it is kept and retried unless the API refused it). Default: one console warning per minute. */
  onError?: (error: unknown) => void;
}

export interface RequestMonitor {
  /** Express / Connect middleware: `app.use(monitor.middleware)`. Register it before your routes. */
  middleware: (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;
  /** Wraps a plain Node handler: `http.createServer(monitor.wrap(handler))`. */
  wrap: <Req extends IncomingMessage, Res extends ServerResponse, R>(handler: (req: Req, res: Res) => R) => (req: Req, res: Res) => R;
  /** Records a request you measured yourself. */
  record: (entry: RequestRecord) => void;
  /** Sends everything waiting now. */
  flush: () => Promise<void>;
  /** Stops the timer and sends what is left; call it on shutdown (e.g. on SIGTERM). */
  close: () => Promise<void>;
  /** Requests waiting to be sent. */
  readonly pending: number;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']);
const API_MAX_BATCH = 500;

type RoutedRequest = IncomingMessage & { originalUrl?: string; baseUrl?: string; route?: { path?: unknown } };

/** `/orders/:id` when Express matched a route (so ids don't split one endpoint into thousands), else the path without the query. */
function defaultEndpoint(req: RoutedRequest): string {
  const routePath = req.route?.path;
  if (typeof routePath === 'string') return `${req.baseUrl ?? ''}${routePath}` || '/';
  const url = req.originalUrl ?? req.url ?? '/';
  return url.split('?')[0] || '/';
}

function clientIp(req: IncomingMessage): string | undefined {
  const forwarded = req.headers['x-forwarded-for'];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return (first || req.socket?.remoteAddress || undefined)?.slice(0, 64);
}

function warnAtMostEveryMinute(): (error: unknown) => void {
  let last = 0;
  return (error) => {
    if (Date.now() - last < 60_000) return;
    last = Date.now();
    console.warn(`[apexmonitor] could not send request data: ${(error as Error)?.message ?? error}`);
  };
}

/**
 * Records every HTTP request your server handles and sends them to ApexMonitor in batches.
 * Recording costs a timer and an array push; sending happens in the background and never
 * throws into your app. Failed batches are retried on the next flush with the same
 * idempotency key, so a batch that did arrive is stored once; batches the API refuses as invalid are dropped.
 *
 * ```ts
 * const apex = new ApexClient({ baseUrl, auth: { type: 'apiKey', key: process.env.APEX_API_KEY! } });
 * const monitor = createRequestMonitor(apex, { ignore: ['/health'] });
 * app.use(monitor.middleware);
 * process.on('SIGTERM', () => void monitor.close());
 * ```
 */
export function createRequestMonitor(
  client: { ingest: { batch: (body: unknown, options?: RequestOptions) => Promise<unknown> } } | Pick<ApexClient, 'ingest'>,
  options: RequestMonitorOptions = {},
): RequestMonitor {
  const flushIntervalMs = options.flushIntervalMs ?? 2000;
  const batchSize = Math.min(Math.max(1, options.batchSize ?? 200), API_MAX_BATCH);
  const maxQueue = Math.max(batchSize, options.maxQueue ?? 10_000);
  const ignore = options.ignore ?? [];
  const endpointOf = options.endpointOf ?? defaultEndpoint;
  const onError = options.onError ?? warnAtMostEveryMinute();

  const queue: RequestRecord[] = [];
  // A batch that failed keeps its idempotency key: if the first try did reach the server, the
  // retry is recognised as the same batch and not stored twice.
  let retry: { key: string; head: RequestRecord; size: number } | null = null;
  let sending: Promise<void> | null = null;
  let closed = false;

  const isIgnored = (path: string) => ignore.some((rule) => (typeof rule === 'string' ? rule === path : rule.test(path)));

  const record = (entry: RequestRecord) => {
    if (closed || !METHODS.has(entry.method)) return;
    queue.push(entry);
    if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
    if (queue.length >= batchSize) void flush();
  };

  const sendOnce = async () => {
    while (queue.length > 0) {
      const same = retry !== null && queue[0] === retry.head && queue.length >= retry.size;
      const size = same ? retry!.size : Math.min(batchSize, API_MAX_BATCH, queue.length);
      const key = same ? retry!.key : newIdempotencyKey();
      const batch = queue.slice(0, size);
      try {
        await client.ingest.batch({ logs: batch }, { idempotencyKey: key });
        queue.splice(0, batch.length);
        retry = null;
      } catch (error) {
        retry = { key, head: batch[0], size: batch.length };
        const status = (error as { status?: number }).status;
        const retryable = (error as { isRetryable?: boolean }).isRetryable ?? true;
        // A 4xx other than 429 will fail the same way again: drop it rather than block the queue forever.
        if (!retryable && status !== undefined && status >= 400 && status < 500 && status !== 429) {
          queue.splice(0, batch.length);
          retry = null;
        }
        onError(error);
        return;
      }
    }
  };

  const flush = (): Promise<void> => {
    sending ??= sendOnce().finally(() => {
      sending = null;
    });
    return sending;
  };

  const timer = setInterval(() => void flush(), flushIntervalMs);
  (timer as { unref?: () => void }).unref?.(); // never keeps the process alive

  const observe = (req: IncomingMessage, res: ServerResponse) => {
    const started = performance.now();
    const startedAt = new Date();
    res.once('finish', () => {
      try {
        const endpoint = endpointOf(req);
        if (isIgnored(endpoint) || isIgnored((req.url ?? '/').split('?')[0])) return;
        const userAgent = req.headers['user-agent'];
        record({
          method: (req.method ?? 'GET').toUpperCase(),
          endpoint: endpoint.slice(0, 512),
          statusCode: res.statusCode,
          latencyMs: performance.now() - started,
          timestamp: startedAt.toISOString(),
          ip: clientIp(req),
          userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : undefined,
        });
      } catch (error) {
        onError(error);
      }
    });
  };

  return {
    middleware: (req, res, next) => {
      observe(req, res);
      next();
    },
    wrap:
      <Req extends IncomingMessage, Res extends ServerResponse, R>(handler: (req: Req, res: Res) => R) =>
      (req: Req, res: Res) => {
        observe(req, res);
        return handler(req, res);
      },
    record,
    flush,
    close: async () => {
      closed = true;
      clearInterval(timer);
      await flush();
    },
    get pending() {
      return queue.length;
    },
  };
}
