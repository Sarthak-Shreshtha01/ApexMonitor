import { describe, expect, it } from 'vitest';
import { countWithin, evaluate } from '@modules/slos/slo.repository';
import { CreateSloDto, UpdateSloDto } from '@modules/slos/dto/slo.dto';

const PROJECT = 'proj_abcdefghijklmnop';

describe('countWithin', () => {
  it('counts histogram buckets whose upper bound is within the threshold', () => {
    // bucket 0 = ≤1ms, bucket k = (1.1^(k-1), 1.1^k]
    const hist = [];
    hist[0] = 3;
    hist[24] = 5; // 1.1^24 ≈ 9.85ms
    hist[25] = 7; // 1.1^25 ≈ 10.83ms
    expect(countWithin(hist, 10)).toBe(8);
    expect(countWithin(hist, 11)).toBe(15);
    expect(countWithin(hist, 0.5)).toBe(0);
    expect(countWithin(null, 100)).toBe(0);
  });
});

describe('evaluate', () => {
  const w = (total: number, good: number) => ({ total, good });

  it('computes SLI, budget and burn rates', () => {
    const s = evaluate({ target: 99 }, w(10_000, 9_950), w(100, 98), w(600, 594), [
      { day: '2026-12-14', total: 5_000, good: 4_990 },
      { day: '2026-12-15', total: 5_000, good: 4_960 },
    ]);
    expect(s).toMatchObject({
      sli: 99.5,
      total: 10_000,
      bad: 50,
      allowedBad: 100,
      budgetRemaining: 50,
      burnRate1h: 2,
      burnRate6h: 1,
      state: 'healthy',
    });
    expect(s.daily).toEqual([
      { day: '2026-12-14', total: 5_000, bad: 10, budgetRemaining: 80 },
      { day: '2026-12-15', total: 5_000, bad: 40, budgetRemaining: 50 },
    ]);
  });

  it('flags a spent budget as breached, a low or fast-burning one as at risk', () => {
    expect(evaluate({ target: 99 }, w(1000, 980), w(0, 0), w(0, 0), []).state).toBe('breached');
    expect(evaluate({ target: 99 }, w(1000, 992), w(0, 0), w(0, 0), []).state).toBe('at_risk');
    expect(evaluate({ target: 99 }, w(10_000, 9_990), w(100, 90), w(600, 560), []).state).toBe('at_risk');
    // Fast burn in the last hour alone (a blip) is not enough.
    expect(evaluate({ target: 99 }, w(10_000, 9_990), w(100, 90), w(600, 599), []).state).toBe('healthy');
  });

  it('reports no data without traffic', () => {
    const s = evaluate({ target: 99.9 }, w(0, 0), w(0, 0), w(0, 0), []);
    expect(s).toMatchObject({ sli: null, budgetRemaining: null, burnRate1h: null, state: 'no_data' });
  });
});

describe('SLO DTOs', () => {
  it('requires a threshold exactly for latency objectives', () => {
    expect(CreateSloDto.safeParse({ projectId: PROJECT, name: 'a', kind: 'latency', target: 99 }).success).toBe(false);
    expect(CreateSloDto.safeParse({ projectId: PROJECT, name: 'a', kind: 'availability', target: 99, thresholdMs: 5 }).success).toBe(false);
    const ok = CreateSloDto.parse({
      projectId: PROJECT,
      name: ' a ',
      kind: 'latency',
      target: '99.5',
      thresholdMs: 300,
      method: 'get',
      endpoint: '',
    });
    expect(ok).toMatchObject({ name: 'a', target: 99.5, method: 'GET', endpoint: null, windowDays: 30 });
  });
  it('rejects targets at the edges and unknown windows', () => {
    for (const target of [0, 100, 101])
      expect(CreateSloDto.safeParse({ projectId: PROJECT, name: 'a', kind: 'availability', target }).success).toBe(false);
    expect(CreateSloDto.safeParse({ projectId: PROJECT, name: 'a', kind: 'availability', target: 99, windowDays: 14 }).success).toBe(false);
  });
  it('updates need at least one field', () => {
    expect(UpdateSloDto.safeParse({}).success).toBe(false);
    expect(UpdateSloDto.parse({ windowDays: '7' })).toEqual({ windowDays: 7 });
  });
});
