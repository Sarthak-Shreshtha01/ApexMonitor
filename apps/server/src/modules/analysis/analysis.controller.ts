import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { getRedis } from '@infrastructure/redis';
import { successBody } from '@shared/http/api-contract';
import { LOG_RETENTION_DAYS } from '@shared/constants/retention';
import { AnalysisQueryDto, type AnalysisQuery } from './dto/analysis.dto';
import { AnalysisRepository } from './analysis.repository';
import { findings, overall, summarise } from './analysis.model';
import { aiAvailable, aiSummary, evidenceForModel } from './ai-summary';

const CACHE_SECONDS = 60;
const AI_CACHE_SECONDS = 15 * 60;

const scopeText = (q: AnalysisQuery) =>
  q.endpoint ? `${q.method ?? 'any method'} ${q.endpoint}` : q.method ? `all ${q.method} requests` : 'all requests';

/** /analysis: what changed in an incident window against the stretch before it, and the likely causes. */
export class AnalysisController {
  constructor(private readonly repo = new AnalysisRepository()) {}

  private parse(req: Request, source: Record<string, unknown>): AnalysisQuery {
    const q = AnalysisQueryDto.parse({ ...source, projectId: req.project!.id });
    if (q.from.getTime() < Date.now() - LOG_RETENTION_DAYS * 86_400_000) throw new Error('ANALYSIS_OUTSIDE_RETENTION');
    return q;
  }

  private async build(q: AnalysisQuery) {
    const key = `analysis:${q.projectId}:${hash(q)}`;
    const redis = getRedis();
    const hit = await redis.get(key);
    if (hit) return JSON.parse(hit);
    const { totals, dimensions, baseline } = await this.repo.breakdown(q);
    const o = overall(totals);
    const list = findings(totals, dimensions);
    const data = {
      window: { from: q.from.toISOString(), to: q.to.toISOString() },
      baseline: { from: baseline.from.toISOString(), to: baseline.to.toISOString() },
      scope: { method: q.method ?? null, endpoint: q.endpoint ?? null, text: scopeText(q) },
      overall: o,
      summary: summarise(o, list),
      findings: list,
      dimensions,
      ai: { available: aiAvailable() },
    };
    await redis.setex(key, CACHE_SECONDS, JSON.stringify(data));
    return data;
  }

  get = async (req: Request, res: Response): Promise<void> => {
    res.status(200).json(successBody(res, await this.build(this.parse(req, req.query))));
  };

  /** Optional: Claude phrases the same evidence. Sends only aggregated counts (see ai-summary.ts). */
  ai = async (req: Request, res: Response): Promise<void> => {
    const q = this.parse(req, req.body ?? {});
    if (!aiAvailable()) throw new Error('AI_UNAVAILABLE');
    const key = `analysis:${q.projectId}:${hash(q)}:ai`;
    const redis = getRedis();
    const hit = await redis.get(key);
    if (hit) {
      res.status(200).json(successBody(res, JSON.parse(hit)));
      return;
    }
    const data = await this.build(q);
    const summary = await aiSummary(
      evidenceForModel({ overall: data.overall, findings: data.findings, dimensions: data.dimensions, scope: data.scope.text }),
    );
    const body = { summary, declined: summary === null };
    await redis.setex(key, AI_CACHE_SECONDS, JSON.stringify(body));
    res.status(200).json(successBody(res, body));
  };
}

const hash = (q: AnalysisQuery) =>
  createHash('sha256')
    .update(JSON.stringify([q.from.toISOString(), q.to.toISOString(), q.method ?? '', q.endpoint ?? '']))
    .digest('hex')
    .slice(0, 24);
