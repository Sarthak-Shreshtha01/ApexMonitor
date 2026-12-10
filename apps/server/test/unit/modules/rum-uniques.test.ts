import { describe, expect, it, vi } from 'vitest';
import { countProjectUniques, hourBucketsSince, projectHourUniquesKey } from '@modules/rum/rum-uniques';

describe('hourBucketsSince', () => {
  it('lists the UTC hours that start inside the window, as hour_bucket >= from does', () => {
    expect(hourBucketsSince(new Date('2026-12-10T10:20:00Z'), new Date('2026-12-10T12:05:00Z'))).toEqual([
      '2026-12-10T11:00:00.000Z',
      '2026-12-10T12:00:00.000Z',
    ]);
    expect(hourBucketsSince(new Date('2026-12-10T10:00:00Z'), new Date('2026-12-10T10:59:00Z'))).toEqual(['2026-12-10T10:00:00.000Z']);
  });
});

describe('countProjectUniques', () => {
  it('merges every hour of the window in one PFCOUNT per kind', async () => {
    const pfcount = vi.fn().mockResolvedValueOnce(4).mockResolvedValueOnce(6);
    const result = await countProjectUniques(
      { pfcount } as never,
      'proj_x',
      new Date('2026-12-10T10:00:00Z'),
      new Date('2026-12-10T11:30:00Z'),
    );
    expect(result).toEqual({ visitors: 4, sessions: 6 });
    expect(pfcount).toHaveBeenNthCalledWith(
      1,
      projectHourUniquesKey('proj_x', '2026-12-10T10:00:00.000Z', 'visitors'),
      projectHourUniquesKey('proj_x', '2026-12-10T11:00:00.000Z', 'visitors'),
    );
  });

  it('returns null for windows longer than the keys are kept (30 days)', async () => {
    const pfcount = vi.fn();
    const to = new Date('2026-12-31T00:00:00Z');
    expect(await countProjectUniques({ pfcount } as never, 'p', new Date(to.getTime() - 30 * 86_400_000), to)).toBeNull();
    expect(pfcount).not.toHaveBeenCalled();
  });
});
