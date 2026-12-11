import { ApiLog, IApiLog, SUMMARY_INDEX } from './logs.schema';
import { LogsQuery } from './dto/logs-query.dto';

export interface LogListItem {
  reqId: string;
  method: string;
  endpoint: string;
  statusCode: number;
  latencyMs: number;
  ip: string;
  userAgent: string;
  region: string;
  timestamp: string;
  sdkVersion: string;
  tags: string[];
}

export interface LogsSummary {
  total: number;
  errorRate: number;
  avgLatency: number;
}

export class LogsRepository {
  async list(query: LogsQuery): Promise<{ logs: LogListItem[]; total: number; summary: LogsSummary }> {
    const match = this.buildFilter(query);
    const skip = (query.page - 1) * query.limit;

    // One scan: the summary's count is also the pagination total.
    const [logs, aggregateSummary] = await Promise.all([
      ApiLog.find(match).sort({ timestamp: -1 }).skip(skip).limit(query.limit).lean<IApiLog[]>(),
      this.summaryAggregate(query, match),
    ]);

    const summaryRow = aggregateSummary[0] as { total: number; errors: number; avgLatency: number } | undefined;
    const totalForSummary = summaryRow?.total ?? 0;
    const total = totalForSummary;
    const errors = summaryRow?.errors ?? 0;

    return {
      logs: logs.map((log) => ({
        reqId: log.reqId,
        method: log.method,
        endpoint: log.endpoint,
        statusCode: log.statusCode,
        latencyMs: log.latencyMs,
        ip: log.ip,
        userAgent: log.userAgent,
        region: log.region,
        timestamp: new Date(log.timestamp).toISOString(),
        sdkVersion: log.sdkVersion,
        tags: log.tags,
      })),
      total,
      summary: {
        total: totalForSummary,
        errorRate: totalForSummary > 0 ? Number(((errors / totalForSummary) * 100).toFixed(2)) : 0,
        avgLatency: Number((summaryRow?.avgLatency ?? 0).toFixed(2)),
      },
    };
  }

  /** The summary's query plan, for tests: it must be index-only for the dashboard's filters. */
  async explainSummary(query: LogsQuery): Promise<unknown> {
    const match = this.buildFilter(query);
    return this.summaryAggregate(query, match).explain('executionStats');
  }

  /**
   * Count, errors and average latency over every matching log. Only indexed fields are read, so
   * with no text filters MongoDB answers it from SUMMARY_INDEX alone (a covered scan).
   */
  private summaryAggregate(query: LogsQuery, match: Record<string, unknown>) {
    const aggregate = ApiLog.aggregate([
      { $match: match },
      { $project: { _id: 0, statusCode: 1, latencyMs: 1 } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          errors: { $sum: { $cond: [{ $gte: ['$statusCode', 400] }, 1, 0] } },
          avgLatency: { $avg: '$latencyMs' },
        },
      },
    ]);
    // The planner may otherwise pick a narrower index and read every document.
    if (!query.endpoint && !query.search) aggregate.hint(SUMMARY_INDEX);
    return aggregate;
  }

  private buildFilter(query: LogsQuery): Record<string, unknown> {
    const match: Record<string, unknown> = {
      projectId: query.projectId,
    };

    if (query.method) {
      match.method = query.method;
    }

    if (query.statusClass === 'error') {
      match.statusCode = { $gte: 400 };
    } else if (query.statusClass) {
      const start = Number(query.statusClass[0]) * 100;
      match.statusCode = { $gte: start, $lt: start + 100 };
    }

    if (query.endpoint) {
      match.endpoint = { $regex: escapeRegex(query.endpoint), $options: 'i' };
    }

    if (query.search) {
      const safe = escapeRegex(query.search);
      match.$or = [
        { endpoint: { $regex: safe, $options: 'i' } },
        { userAgent: { $regex: safe, $options: 'i' } },
        { ip: { $regex: safe, $options: 'i' } },
      ];
    }

    if (query.from || query.to) {
      match.timestamp = {
        ...(query.from ? { $gte: new Date(query.from) } : {}),
        ...(query.to ? { $lte: new Date(query.to) } : {}),
      };
    }

    return match;
  }
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
