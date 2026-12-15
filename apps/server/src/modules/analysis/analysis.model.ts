import type { Dimension, Row, Side, Totals } from './analysis.repository';

/**
 * Incident analysis as plain rules over counts, so every conclusion can be checked against the
 * evidence shown next to it. No model is involved here; ai-summary.ts may phrase the result.
 */

export type FindingKind = 'concentrated' | 'new' | 'error_rate_up' | 'slower' | 'traffic_surge' | 'dominant_client';

export interface Finding {
  kind: FindingKind;
  dimension: Dimension | 'overall';
  value: string;
  /** One sentence a person can verify from `evidence`. */
  text: string;
  /** 0–100, higher = more likely to explain the incident. */
  score: number;
  evidence: { incident: Side; baseline: Side; errorShare?: number; trafficShare?: number; baselineTrafficShare?: number };
}

export interface Overall {
  incident: { requests: number; errors: number; errorRate: number; p95: number | null; requestsPerMinute: number };
  baseline: { requests: number; errors: number; errorRate: number; p95: number | null; requestsPerMinute: number };
}

const MIN_ERRORS = 5;
const MIN_REQUESTS = 20;
const rate = (s: Side) => (s.requests > 0 ? (s.errors / s.requests) * 100 : 0);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const r1 = (n: number) => Number(n.toFixed(1));

const LABEL: Record<Dimension, string> = {
  endpoint: 'endpoint',
  status: 'status code',
  region: 'country',
  client: 'client',
  userAgent: 'user agent',
  sdkVersion: 'SDK version',
  tag: 'tag',
};

/** What a status code usually means for whoever is on call. */
export const STATUS_HINTS: Record<string, string> = {
  '500': 'an unhandled error in the application',
  '502': 'a dependency or upstream returning bad responses',
  '503': 'the service or a dependency being unavailable or overloaded',
  '504': 'a dependency timing out',
  '429': 'rate limiting',
  '401': 'authentication failing (expired or rotated credentials?)',
  '403': 'permissions or a blocked client',
  '404': 'a missing route or resource (a bad deploy or a broken link?)',
  '408': 'clients timing out',
  '400': 'clients sending invalid requests',
  '409': 'conflicting writes',
  '422': 'validation rejecting requests',
};

const describe = (dim: Dimension, value: string) => {
  if (dim === 'status') return `status ${value}`;
  if (dim === 'client') return `one client (${value.slice(0, 10)}…)`;
  if (dim === 'endpoint') return value;
  if (dim === 'userAgent' && value.length > 48) return `user agent ${value.slice(0, 45)}…`;
  return `${LABEL[dim]} ${value}`;
};

export function overall(t: Totals): Overall {
  const view = (s: Side & { minutes: number }) => ({
    requests: s.requests,
    errors: s.errors,
    errorRate: r1(rate(s)),
    p95: s.p95,
    requestsPerMinute: r1(s.requests / s.minutes),
  });
  return { incident: view(t.incident), baseline: view(t.baseline) };
}

export function findings(totals: Totals, dimensions: Record<Dimension, Row[]>): Finding[] {
  const out: Finding[] = [];
  const inc = totals.incident;
  const base = totals.baseline;
  const hasBaseline = base.requests >= MIN_REQUESTS;

  // Overall traffic surge: load can explain errors and latency on its own.
  const incRpm = inc.requests / inc.minutes;
  const baseRpm = base.requests / base.minutes;
  if (hasBaseline && inc.requests >= MIN_REQUESTS && incRpm >= 2 * baseRpm) {
    out.push({
      kind: 'traffic_surge',
      dimension: 'overall',
      value: 'all requests',
      text: `Traffic was ${r1(incRpm / baseRpm)}× the usual rate (${r1(incRpm)} vs ${r1(baseRpm)} requests/min).`,
      score: Math.min(70, 30 + 10 * Math.log2(incRpm / baseRpm)),
      evidence: { incident: inc, baseline: base },
    });
  }

  const overallRate = rate(inc);
  for (const [dim, rows] of Object.entries(dimensions) as [Dimension, Row[]][]) {
    for (const row of rows) {
      const errorShare = inc.errors > 0 ? row.incident.errors / inc.errors : 0;
      const trafficShare = inc.requests > 0 ? row.incident.requests / inc.requests : 0;
      const baselineTrafficShare = base.requests > 0 ? row.baseline.requests / base.requests : 0;
      const evidence = {
        incident: row.incident,
        baseline: row.baseline,
        errorShare: r1(errorShare * 100),
        trafficShare: r1(trafficShare * 100),
        baselineTrafficShare: r1(baselineTrafficShare * 100),
      };
      const what = describe(dim, row.value);
      // A value carrying (nearly) all the traffic is the whole service, not an explanation.
      const wholeService = dim !== 'status' && trafficShare >= 0.9;

      // Errors pile up on one value well beyond its share of traffic, and more than they did before:
      // a value that always carries most failures (a 404-prone route) is the usual state, not a cause.
      // (Status codes are errors by definition: shown as the mix.)
      const baselineErrorShare = base.errors > 0 ? row.baseline.errors / base.errors : 0;
      const newlyConcentrated = base.errors < MIN_ERRORS || errorShare - baselineErrorShare >= 0.15;
      if (inc.errors >= MIN_ERRORS && errorShare >= 0.5 && !wholeService && newlyConcentrated) {
        const beyond = dim === 'status' ? errorShare : errorShare - trafficShare;
        if (beyond >= 0.2 || (dim !== 'status' && errorShare >= 0.8)) {
          const hint = dim === 'status' && STATUS_HINTS[row.value] ? `, which usually means ${STATUS_HINTS[row.value]}` : '';
          out.push({
            kind: 'concentrated',
            dimension: dim,
            value: row.value,
            text:
              dim === 'status'
                ? `${pct(errorShare)} of the failed requests were ${row.value}s${hint}.`
                : `${pct(errorShare)} of the failed requests came from ${what}, which sent ${pct(trafficShare)} of the traffic.`,
            score: Math.round(40 + 50 * Math.min(1, beyond + (dim === 'status' ? 0 : 0.2)) - (dim === 'status' ? 10 : 0)),
            evidence,
          });
        }
      }

      // Something that didn't exist before: a deploy (tag, SDK version), a new route or a new client.
      if (hasBaseline && row.baseline.requests === 0 && row.incident.requests >= Math.max(5, inc.requests * 0.05) && dim !== 'status') {
        const failing = row.incident.errors > 0 ? `, ${pct(row.incident.errors / row.incident.requests)} of them failing` : '';
        out.push({
          kind: 'new',
          dimension: dim,
          value: row.value,
          text: `${capital(what)} first appeared in this window (${pct(trafficShare)} of requests${failing}).`,
          score: Math.round(
            (dim === 'tag' || dim === 'sdkVersion' ? 55 : dim === 'endpoint' ? 40 : 30) +
              35 * Math.min(1, errorShare) +
              10 * Math.min(1, trafficShare),
          ),
          evidence,
        });
      }

      // This value fails much more than it used to, and clearly more than the service as a whole.
      if (
        hasBaseline &&
        dim !== 'status' &&
        !wholeService &&
        rate(row.incident) >= 1.3 * overallRate &&
        row.incident.requests >= MIN_REQUESTS &&
        row.incident.errors >= MIN_ERRORS &&
        row.baseline.requests >= MIN_REQUESTS
      ) {
        const now = rate(row.incident);
        const before = rate(row.baseline);
        if (now - before >= 5 && now >= 2 * before) {
          out.push({
            kind: 'error_rate_up',
            dimension: dim,
            value: row.value,
            text: `${capital(what)} failed ${r1(now)}% of the time, up from ${r1(before)}%.`,
            score: Math.round(25 + Math.min(45, (now - before) / 2) + 20 * errorShare),
            evidence,
          });
        }
      }

      // Much slower than before (p95).
      if (
        hasBaseline &&
        dim === 'endpoint' &&
        row.incident.requests >= MIN_REQUESTS &&
        row.baseline.requests >= MIN_REQUESTS &&
        row.incident.p95 !== null &&
        row.baseline.p95 !== null &&
        row.baseline.p95 > 0 &&
        row.incident.p95 >= 2 * row.baseline.p95 &&
        row.incident.p95 - row.baseline.p95 >= 100
      ) {
        out.push({
          kind: 'slower',
          dimension: dim,
          value: row.value,
          text: `${capital(what)} p95 went from ${row.baseline.p95}ms to ${row.incident.p95}ms.`,
          score: Math.round(25 + Math.min(40, 10 * Math.log2(row.incident.p95 / row.baseline.p95)) + 15 * trafficShare),
          evidence,
        });
      }

      // One caller sending far more than usual (abuse, a retry storm, a broken integration).
      if (dim === 'client' && inc.requests >= MIN_REQUESTS && trafficShare >= 0.4 && trafficShare - baselineTrafficShare >= 0.25) {
        out.push({
          kind: 'dominant_client',
          dimension: dim,
          value: row.value,
          text: `${capital(what)} sent ${pct(trafficShare)} of all requests (usually ${pct(baselineTrafficShare)}): a retry loop, a broken integration or abuse.`,
          score: Math.round(35 + 40 * (trafficShare - baselineTrafficShare)),
          evidence,
        });
      }
    }
  }
  return out.sort((a, b) => b.score - a.score || a.text.localeCompare(b.text)).slice(0, 12);
}

/** Two or three sentences: what happened, then the best-supported explanations. */
export function summarise(o: Overall, list: Finding[]): string {
  const parts: string[] = [];
  const { incident: i, baseline: b } = o;
  if (i.requests === 0)
    return 'No requests were recorded in this window, so there is nothing to analyse. If you expected traffic, the service or its SDK may have stopped sending.';
  const what: string[] = [];
  if (i.errorRate >= b.errorRate + 1) what.push(`the error rate rose to ${i.errorRate}% (usually ${b.errorRate}%)`);
  if (i.p95 !== null && b.p95 !== null && b.p95 > 0 && i.p95 >= 1.5 * b.p95)
    what.push(`p95 latency rose to ${i.p95}ms (usually ${b.p95}ms)`);
  if (b.requestsPerMinute > 0 && i.requestsPerMinute <= 0.5 * b.requestsPerMinute)
    what.push(`traffic fell to ${i.requestsPerMinute} requests/min (usually ${b.requestsPerMinute})`);
  parts.push(
    what.length
      ? `In this window ${what.join(', and ')}.`
      : `Error rate (${i.errorRate}%) and latency look close to usual for this window.`,
  );
  const top = list.filter((f) => f.score >= 45).slice(0, 2);
  if (top.length) parts.push(`Most likely related: ${top.map((f) => lower(f.text.replace(/\.$/, ''))).join('; and ')}.`);
  else if (what.length) parts.push('No single endpoint, status, client or version stands out; the change is spread across the service.');
  return parts.join(' ');
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
