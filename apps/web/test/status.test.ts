import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchPublicStatus, headline, PublicStatus } from '@/features/status/api/status.service';

const status = (overrides: Partial<Record<string, PublicStatus['status']>> = {}): PublicStatus => {
  const components = [
    { id: 'app', name: 'Dashboard and API', status: 'operational' as const },
    { id: 'ingest', name: 'Data ingestion', status: 'operational' as const },
    { id: 'alerts', name: 'Alert evaluation', status: 'operational' as const },
  ].map((c) => ({ ...c, status: overrides[c.id] ?? c.status }));
  const rank = { operational: 0, degraded: 1, down: 2 };
  const worst = components.reduce((a, c) => (rank[c.status] > rank[a] ? c.status : a), 'operational' as PublicStatus['status']);
  return { status: worst, updatedAt: '2026-12-12T00:00:00.000Z', components };
};

describe('status page headline', () => {
  it('says all is well, or names what is affected', () => {
    expect(headline(status(), false)).toEqual({ tone: 'operational', text: 'All systems operational' });
    expect(headline(status({ alerts: 'degraded' }), false)).toEqual({
      tone: 'degraded',
      text: 'Degraded: alert evaluation. Data may arrive or alert late.',
    });
    expect(headline(status({ app: 'down', ingest: 'degraded' }), false)).toEqual({
      tone: 'down',
      text: 'Outage: dashboard and api, data ingestion',
    });
  });

  it('an API that does not answer is an outage, not "checking"', () => {
    expect(headline(undefined, true).tone).toBe('down');
    expect(headline(undefined, false).text).toBe('Checking…');
  });
});

describe('fetchPublicStatus', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the envelope from GET /status without credentials', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: status() }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await fetchPublicStatus('https://api.example.com')).status).toBe('operational');
    expect(fetchMock).toHaveBeenCalledWith('https://api.example.com/status', { cache: 'no-store' });
  });

  it('throws on an error response so the page shows the outage', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad gateway', { status: 502 })),
    );
    await expect(fetchPublicStatus('https://api.example.com')).rejects.toThrow('502');
  });
});
