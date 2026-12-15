import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakePg, FakeRedis, PROJECT_A } from '../../helpers/fakes';

const pg = new FakePg();
const redis = new FakeRedis();
vi.mock('@infrastructure/db/postgres', () => ({ getPg: () => pg }));
vi.mock('@infrastructure/redis', () => ({ getRedis: () => redis }));
const recordSafe = vi.fn(async () => undefined);
vi.mock('@shared/services/audit-log.service', () => ({ auditLogService: { recordSafe } }));

const alertsRepo = {
  getActiveRules: vi.fn(),
  getWindowStats: vi.fn(),
  recordEvaluation: vi.fn(),
  transition: vi.fn(),
  isConfirmedMemberEmail: vi.fn(),
};
vi.mock('@modules/alerts/alerts.repository', () => ({
  AlertsRepository: class {
    constructor() {
      return alertsRepo;
    }
  },
}));
const sloRepo = { get: vi.fn(), status: vi.fn() };
vi.mock('@modules/slos/slo.repository', () => ({
  SloRepository: class {
    constructor() {
      return sloRepo;
    }
  },
}));

const { evaluateSloRule, shouldRemediate, remediationNotification, AlertWorker } = await import('@workers/alert.worker');
const { deliverRemediation } = await import('@modules/alerts/remediation');
const { UnsafeWebhookError } = await import('@shared/net/webhook');
const { OUTBOX_MAX_ATTEMPTS, PermanentDeliveryError } = await import('@shared/outbox/outbox');

const status = (o: Record<string, unknown> = {}) =>
  ({
    sli: 99,
    total: 1000,
    bad: 10,
    allowedBad: 10,
    budgetRemaining: 50,
    burnRate1h: 1,
    burnRate6h: 1,
    state: 'healthy',
    daily: [],
    ...o,
  }) as never;

const rule = (o: Record<string, unknown> = {}) =>
  ({
    id: 3,
    project_id: PROJECT_A,
    name: 'Checkout budget',
    condition_type: 'slo_burn_rate',
    endpoint_filter: null,
    threshold: 14.4,
    window_minutes: 60,
    notify_webhook: null,
    notify_email: null,
    notify_slack: null,
    slo_id: 6,
    remediation_url: null,
    remediation_dry_run: true,
    remediation_cooldown_minutes: 30,
    last_remediated_at: null,
    state: 'ok',
    is_active: true,
    ...o,
  }) as never;

beforeEach(() => {
  pg.calls = [];
  recordSafe.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('evaluateSloRule (multi-window burn rate)', () => {
  it('breaches only when both the 1h and the 6h burn reach the threshold', () => {
    expect(evaluateSloRule({ threshold: 14.4 }, 'Checkout', status({ burnRate1h: 20, burnRate6h: 15 }))).toMatchObject({
      breached: true,
      value: 20,
    });
    // A short spike alone does not page.
    expect(evaluateSloRule({ threshold: 14.4 }, 'Checkout', status({ burnRate1h: 30, burnRate6h: 2 })).breached).toBe(false);
    expect(evaluateSloRule({ threshold: 14.4 }, 'Checkout', status({ burnRate1h: 2, burnRate6h: 20 })).breached).toBe(false);
  });

  it('breaches once the budget is spent, whatever the burn rate, and says so plainly', () => {
    const e = evaluateSloRule({ threshold: 14.4 }, 'Checkout', status({ burnRate1h: 2, burnRate6h: 3, budgetRemaining: -532.7 }));
    expect(e.breached).toBe(true);
    expect(e.summary).toContain('the budget is spent (532.7% over)');
    expect(e.summary).not.toContain('-532.7%');
  });

  it('no traffic in the last hour never breaches', () => {
    expect(evaluateSloRule({ threshold: 1 }, 'Checkout', status({ burnRate1h: null, total: 0, budgetRemaining: null }))).toMatchObject({
      breached: false,
      value: null,
    });
  });
});

describe('shouldRemediate (cooldown)', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  it('needs a hook, then runs at most once per cooldown', () => {
    expect(shouldRemediate(rule(), now)).toBe(false);
    expect(shouldRemediate(rule({ remediation_url: 'https://h.example/x' }), now)).toBe(true);
    expect(shouldRemediate(rule({ remediation_url: 'https://h.example/x', last_remediated_at: '2026-12-15T11:45:00Z' }), now)).toBe(false);
    expect(shouldRemediate(rule({ remediation_url: 'https://h.example/x', last_remediated_at: '2026-12-15T11:30:00Z' }), now)).toBe(true);
  });
});

describe('remediationNotification', () => {
  it('carries the hook, the dry-run flag and a body the receiver can act on', () => {
    const n = remediationNotification(rule({ remediation_url: 'https://h.example/x', remediation_dry_run: false }), 'Alert: x.', 20);
    expect(n.topic).toBe('alert.remediation');
    expect(n.payload).toMatchObject({
      url: 'https://h.example/x',
      dryRun: false,
      ruleId: 3,
      projectId: PROJECT_A,
      body: { action: 'remediate', text: 'Alert: x.', value: 20, rule: { id: 3, condition: 'slo_burn_rate', threshold: 14.4 } },
    });
  });
});

describe('AlertWorker with SLO rules and remediation', () => {
  const worker = new AlertWorker({ singleton: false }) as unknown as { evaluateRules(): Promise<boolean>; stop(): void };
  beforeEach(() => {
    Object.values(alertsRepo).forEach((f) => f.mockReset());
    Object.values(sloRepo).forEach((f) => f.mockReset());
    alertsRepo.transition.mockResolvedValue(41);
    sloRepo.get.mockResolvedValue({ id: 6, name: 'Checkout succeeds' });
  });
  afterEach(() => worker.stop());

  it('evaluates the objective (not the raw window) and fires with a remediation queued and stamped', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ remediation_url: 'https://h.example/x' })]);
    sloRepo.status.mockResolvedValue(status({ burnRate1h: 20, burnRate6h: 16 }));
    await worker.evaluateRules();
    expect(sloRepo.get).toHaveBeenCalledWith(PROJECT_A, 6);
    expect(alertsRepo.getWindowStats).not.toHaveBeenCalled();
    expect(alertsRepo.recordEvaluation).toHaveBeenCalledWith(3, 20);
    const call = alertsRepo.transition.mock.calls.at(-1)!;
    expect(call.slice(1, 3)).toEqual(['ok', 'firing']);
    expect(call[3]).toContain('“Checkout succeeds” is burning its error budget at 20.0× (1h)');
    expect((call[5] as Array<{ topic: string }>).map((n) => n.topic)).toContain('alert.remediation');
    expect(call[6]).toBe(true);
  });

  it('inside the cooldown it fires without calling the hook again', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ remediation_url: 'https://h.example/x', last_remediated_at: new Date() })]);
    sloRepo.status.mockResolvedValue(status({ burnRate1h: 20, burnRate6h: 16 }));
    await worker.evaluateRules();
    const call = alertsRepo.transition.mock.calls.at(-1)!;
    expect((call[5] as Array<{ topic: string }>).map((n) => n.topic)).not.toContain('alert.remediation');
    expect(call[6]).toBe(false);
  });

  it('resolving never remediates', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule({ state: 'firing', remediation_url: 'https://h.example/x' })]);
    sloRepo.status.mockResolvedValue(status());
    await worker.evaluateRules();
    const call = alertsRepo.transition.mock.calls.at(-1)!;
    expect(call.slice(1, 3)).toEqual(['firing', 'ok']);
    expect(call[6]).toBe(false);
  });

  it('a deleted objective is skipped without touching the rule', async () => {
    alertsRepo.getActiveRules.mockResolvedValue([rule()]);
    sloRepo.get.mockResolvedValue(null);
    await worker.evaluateRules();
    expect(alertsRepo.recordEvaluation).not.toHaveBeenCalled();
    expect(alertsRepo.transition).not.toHaveBeenCalled();
  });
});

describe('deliverRemediation (outbox handler)', () => {
  const message = (o: Record<string, unknown> = {}, attempts = 1) => ({
    id: 1,
    topic: 'alert.remediation',
    projectId: PROJECT_A,
    attempts,
    payload: {
      url: 'https://h.example/rollback',
      dryRun: false,
      ruleId: 3,
      ruleName: 'Checkout',
      projectId: PROJECT_A,
      eventId: 22,
      body: { action: 'remediate' },
      ...o,
    },
  });
  const runStatus = () => pg.calls.at(-1)!.params[6];

  it('dry run: records the run and calls nothing', async () => {
    const send = vi.fn();
    await deliverRemediation(message({ dryRun: true }), send);
    expect(send).not.toHaveBeenCalled();
    expect(pg.calls.at(-1)!.sql).toContain('INSERT INTO remediation_runs');
    expect(runStatus()).toBe('dry_run');
    expect(recordSafe).toHaveBeenCalledWith(expect.objectContaining({ action: 'remediation.dry_run', projectId: PROJECT_A }));
  });

  it('live: POSTs with the event id header (idempotency) and records success', async () => {
    const send = vi.fn(async () => 202);
    await deliverRemediation(message(), send);
    expect(send).toHaveBeenCalledWith(
      'https://h.example/rollback',
      { action: 'remediate', eventId: 22 },
      { headers: { 'x-apexmonitor-event-id': '22' } },
    );
    expect(runStatus()).toBe('succeeded');
    expect(pg.calls.at(-1)!.params[8]).toBe(202);
    expect(recordSafe).toHaveBeenCalledWith(expect.objectContaining({ action: 'remediation.succeeded' }));
  });

  it('a transient failure is retried by the outbox (rethrown, recorded as retrying, not audited)', async () => {
    const send = vi.fn(async () => {
      throw new Error('HTTP 503');
    });
    await expect(deliverRemediation(message(), send)).rejects.toThrow('HTTP 503');
    expect(runStatus()).toBe('retrying');
    expect(recordSafe).not.toHaveBeenCalled();
  });

  it('the last attempt fails for good and is audited', async () => {
    const send = vi.fn(async () => {
      throw new Error('HTTP 503');
    });
    await expect(deliverRemediation(message({}, OUTBOX_MAX_ATTEMPTS), send)).rejects.toThrow('HTTP 503');
    expect(runStatus()).toBe('failed');
    expect(recordSafe).toHaveBeenCalledWith(expect.objectContaining({ action: 'remediation.failed' }));
  });

  it('an unsafe URL is a permanent failure: no retries', async () => {
    const send = vi.fn(async () => {
      throw new UnsafeWebhookError('private address');
    });
    await expect(deliverRemediation(message(), send)).rejects.toBeInstanceOf(PermanentDeliveryError);
    expect(runStatus()).toBe('failed');
  });
});
