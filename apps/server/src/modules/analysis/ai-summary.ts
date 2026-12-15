import Anthropic from '@anthropic-ai/sdk';
import { config } from '@config';
import type { Finding, Overall } from './analysis.model';
import type { Dimension, Row } from './analysis.repository';

/** Dimensions that may leave the server: no client IP hashes or user agents. */
const SHAREABLE: Dimension[] = ['endpoint', 'status', 'region', 'sdkVersion', 'tag'];
const ROWS_PER_DIMENSION = 8;

export function aiAvailable(): boolean {
  return !!config.ANTHROPIC_API_KEY;
}

/** What is sent: totals, the top values per shareable dimension and the rule-based findings. Exported for tests and docs. */
export function evidenceForModel(input: { overall: Overall; findings: Finding[]; dimensions: Record<Dimension, Row[]>; scope: string }) {
  return {
    scope: input.scope,
    overall: input.overall,
    findings: input.findings
      .filter((f) => f.dimension !== 'client' && f.dimension !== 'userAgent')
      .map((f) => ({ kind: f.kind, text: f.text, score: f.score })),
    breakdowns: Object.fromEntries(
      SHAREABLE.map((d) => [
        d,
        input.dimensions[d].slice(0, ROWS_PER_DIMENSION).map((r) => ({ value: r.value, incident: r.incident, baseline: r.baseline })),
      ]),
    ),
  };
}

const SYSTEM = `You help on-call engineers understand an incident in an HTTP API from aggregated telemetry.
You get JSON: the incident window against a baseline just before it, per-dimension breakdowns (requests, errors = status >= 400, serverErrors = 5xx, p95 ms), and findings computed by fixed rules.
Write at most four short sentences of plain text, no markdown: what changed, the most likely cause, and the first thing to check.
Only state what the numbers support, and say when they don't point to a cause. Name endpoints, status codes and versions exactly as given.`;

let client: Anthropic | null = null;

/**
 * A short natural-language summary from Claude. Returns null when the model declined; throws
 * AI_UNAVAILABLE when no key is configured and AI_FAILED when the call fails.
 */
export async function aiSummary(evidence: ReturnType<typeof evidenceForModel>): Promise<string | null> {
  if (!config.ANTHROPIC_API_KEY) throw new Error('AI_UNAVAILABLE');
  client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, timeout: 60_000, maxRetries: 1 });
  try {
    const response = await client.beta.messages.create({
      model: config.AI_ANALYSIS_MODEL,
      max_tokens: 2000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: JSON.stringify(evidence) }],
    });
    if (response.stop_reason === 'refusal') return null;
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    return text || null;
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      console.error(`[AI summary] Claude API error ${error.status}: ${error.message}`);
    } else {
      console.error('[AI summary] failed:', (error as Error).message);
    }
    throw new Error('AI_FAILED');
  }
}
