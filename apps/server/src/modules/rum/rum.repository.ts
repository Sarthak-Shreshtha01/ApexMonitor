import { getPg } from '@infrastructure/db/postgres';
import { getRedis } from '@infrastructure/redis';
import { RumQuery } from './dto/rum-query.dto';
import { countProjectUniques } from './rum-uniques';

export class RumRepository {
  private get db() {
    return getPg();
  }

  private getInterval(timeframe: RumQuery['timeframe']): string {
    const map: Record<RumQuery['timeframe'], string> = {
      '1h': '1 hour',
      '6h': '6 hours',
      '24h': '24 hours',
      '7d': '7 days',
      '30d': '30 days',
    };

    return map[timeframe];
  }

  async getOverview(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          COALESCE(SUM(page_views), 0)::int AS page_views,
          COALESCE(SUM(unique_visitors), 0)::int AS unique_visitors,
          COALESCE(SUM(unique_sessions), 0)::int AS unique_sessions,
          -- Weighted by samples: a plain AVG of row averages gives one slow sample the weight of thousands.
          COALESCE(SUM(avg_ttfb_ms * ttfb_samples) / NULLIF(SUM(ttfb_samples) FILTER (WHERE avg_ttfb_ms IS NOT NULL), 0), 0)::float AS avg_ttfb_ms,
          COALESCE(SUM(avg_fcp_ms * fcp_samples) / NULLIF(SUM(fcp_samples) FILTER (WHERE avg_fcp_ms IS NOT NULL), 0), 0)::float AS avg_fcp_ms,
          COALESCE(SUM(avg_lcp_ms * lcp_samples) / NULLIF(SUM(lcp_samples) FILTER (WHERE avg_lcp_ms IS NOT NULL), 0), 0)::float AS avg_lcp_ms,
          date_trunc('hour', NOW() - $2::interval, 'UTC') AS window_start,
          NOW() AS window_end
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
      `,
      [query.projectId, interval],
    );

    const row = rows[0];
    if (row) {
      // Distinct over the whole window (the summed per-row counts above are only a fallback for
      // windows longer than the HyperLogLogs are kept).
      const uniques = await countProjectUniques(getRedis(), query.projectId, new Date(row.window_start), new Date(row.window_end));
      const { window_start: _start, window_end: _end, ...totals } = row;
      void _start;
      void _end;
      // An empty HyperLogLog with page views in Postgres means Redis lost its data: keep the sums.
      if (uniques && uniques.visitors > 0) {
        totals.unique_visitors = Math.min(uniques.visitors, totals.unique_visitors);
        totals.unique_sessions = Math.min(uniques.sessions, totals.unique_sessions);
      }
      return totals;
    }

    return (
      rows[0] ?? {
        page_views: 0,
        unique_visitors: 0,
        unique_sessions: 0,
        avg_ttfb_ms: 0,
        avg_fcp_ms: 0,
        avg_lcp_ms: 0,
      }
    );
  }

  async getSeries(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          hour_bucket AS bucket,
          SUM(page_views)::int AS page_views,
          COALESCE(AVG(avg_ttfb_ms), 0)::float AS avg_ttfb_ms,
          COALESCE(AVG(avg_fcp_ms), 0)::float AS avg_fcp_ms,
          COALESCE(AVG(avg_lcp_ms), 0)::float AS avg_lcp_ms
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
        GROUP BY hour_bucket
        ORDER BY hour_bucket ASC
      `,
      [query.projectId, interval],
    );

    return rows;
  }

  async getTopPaths(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          path,
          SUM(page_views)::int AS page_views,
          COALESCE(AVG(avg_lcp_ms), 0)::float AS avg_lcp_ms,
          COALESCE(AVG(avg_fcp_ms), 0)::float AS avg_fcp_ms,
          COALESCE(AVG(avg_ttfb_ms), 0)::float AS avg_ttfb_ms
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
        GROUP BY path
        ORDER BY page_views DESC
        LIMIT $3
      `,
      [query.projectId, interval, query.limit],
    );

    return rows;
  }

  async getDeviceBreakdown(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          device_type,
          browser_name,
          SUM(page_views)::int AS page_views,
          COALESCE(AVG(avg_lcp_ms), 0)::float AS avg_lcp_ms
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
        GROUP BY device_type, browser_name
        ORDER BY page_views DESC
      `,
      [query.projectId, interval],
    );

    return rows;
  }

  async getGeoBreakdown(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          country_code,
          region_code,
          SUM(page_views)::int AS page_views,
          COALESCE(AVG(avg_lcp_ms), 0)::float AS avg_lcp_ms
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
        GROUP BY country_code, region_code
        ORDER BY page_views DESC
        LIMIT $3
      `,
      [query.projectId, interval, query.limit],
    );

    return rows;
  }

  async getReferrerBreakdown(query: RumQuery) {
    const interval = this.getInterval(query.timeframe);

    const { rows } = await this.db.query(
      `
        SELECT
          referrer_source,
          SUM(page_views)::int AS page_views
        FROM hourly_rum_metrics
        WHERE project_id = $1
          AND hour_bucket >= date_trunc('hour', NOW() - $2::interval, 'UTC')
        GROUP BY referrer_source
        ORDER BY page_views DESC
        LIMIT $3
      `,
      [query.projectId, interval, query.limit],
    );

    return rows;
  }
}
