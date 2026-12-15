import { describe, expect, it } from 'vitest';
import { compareTo } from '@/shared/format/compare';
import { statusMeaning, statusName } from '@/shared/format/http-status';
import { activityCategory, describeActivity } from '@/features/activity/model/describe';
import { ROUTES } from '@/shared/routes/routes';
import { ENDPOINTS } from '@/shared/api/endpoints';
import type { ActivityEvent } from '@/features/metrics/api/explorer.service';

const ev = (action: string, metadata: Record<string, unknown> = {}, resourceId: string | null = null): ActivityEvent => ({
  id: 1,
  action,
  resourceType: 'x',
  resourceId,
  metadata,
  ipAddress: null,
  createdAt: '',
  actor: null,
});

describe('compareTo (vs previous period)', () => {
  it('relative change, coloured by whether higher is worse', () => {
    expect(compareTo(150, 100, { higherIsWorse: true })).toEqual({ text: '+50%', tone: 'bad' });
    expect(compareTo(50, 100, { higherIsWorse: true })).toEqual({ text: '−50%', tone: 'good' });
    expect(compareTo(150, 100)).toEqual({ text: '+50%', tone: 'good' });
    expect(compareTo(105, 100)).toEqual({ text: '+5.0%', tone: 'neutral' });
    expect(compareTo(100.5, 100).text).toBe('no change');
  });
  it('nothing before: "new"; nothing at all: no change', () => {
    expect(compareTo(10, 0).text).toBe('new');
    expect(compareTo(0, 0).text).toBe('no change');
    expect(compareTo(NaN, 1).text).toBe('');
  });
  it('rates compare in points', () => {
    expect(compareTo(10.7, 8, { higherIsWorse: true, points: true })).toEqual({ text: '+2.7 pts', tone: 'bad' });
    expect(compareTo(1.2, 1.5, { higherIsWorse: true, points: true })).toEqual({ text: '−0.3 pts', tone: 'neutral' });
    expect(compareTo(2, 2.05, { points: true }).text).toBe('no change');
  });
});

describe('HTTP status names', () => {
  it('names common codes and falls back by class', () => {
    expect(statusName(502)).toBe('Bad Gateway');
    expect(statusName(599)).toBe('Server error');
    expect(statusName(418)).toBe('Client error');
    expect(statusMeaning(503)).toMatch(/API failed/);
    expect(statusMeaning(429)).toMatch(/rate limited/);
  });
});

describe('activity sentences', () => {
  it('describes each recorded action', () => {
    expect(describeActivity(ev('key.created', { label: 'ci' }))).toBe('created the API key “ci”');
    expect(describeActivity(ev('project.renamed', { from: 'Old', to: 'Shop' }))).toBe('renamed the project from “Old” to “Shop”');
    expect(describeActivity(ev('project.member_invited', { email: 'a@b.co', role: 'developer' }))).toBe('invited a@b.co as developer');
    expect(describeActivity(ev('alert_rule.created', { name: 'Checkout errors' }))).toBe('created the alert “Checkout errors”');
    expect(describeActivity(ev('project.billing_owner_changed', { from: 'u1', to: 'u2' }), (id) => ({ u1: 'Ada', u2: 'Bo' })[id])).toBe(
      'moved billing from Ada to Bo',
    );
    expect(describeActivity(ev('project.member_role_updated', { role: 'owner' }, 'u2'), () => 'Bo')).toBe("changed Bo's role to owner");
    expect(describeActivity(ev('something.odd_happened'))).toBe('something odd happened');
  });
  it('describes objectives and remediation', () => {
    expect(describeActivity(ev('slo.created', { name: 'Checkout succeeds', target: 99.5 }))).toBe(
      'created the objective “Checkout succeeds” (99.5%)',
    );
    expect(describeActivity(ev('slo.deleted', { name: 'Search' }))).toBe('deleted the objective “Search”');
    expect(describeActivity(ev('remediation.dry_run', { name: 'Rollback', host: 'deploy.example.com' }))).toBe(
      'would have called the remediation hook for “Rollback” (deploy.example.com) (dry run)',
    );
    expect(describeActivity(ev('remediation.succeeded', { name: 'Rollback', host: 'deploy.example.com' }))).toBe(
      'called the remediation hook for “Rollback” at deploy.example.com',
    );
    expect(describeActivity(ev('remediation.failed', { name: 'Rollback', error: 'HTTP 503' }))).toBe(
      'could not call the remediation hook for “Rollback”: HTTP 503',
    );
    expect(activityCategory('slo.updated')).toBe('alerts');
    expect(activityCategory('remediation.failed')).toBe('alerts');
  });
  it('groups actions', () => {
    expect(activityCategory('rum_key.revoked')).toBe('keys');
    expect(activityCategory('project.member_invited')).toBe('team');
    expect(activityCategory('project.invitation_revoked')).toBe('team');
    expect(activityCategory('alert_rule.updated')).toBe('alerts');
    expect(activityCategory('project.billing_owner_changed')).toBe('billing');
    expect(activityCategory('project.renamed')).toBe('project');
  });
});

describe('routes and endpoints for the new pages', () => {
  it('endpoint links survive slashes, colons and odd characters', () => {
    const url = ROUTES.dashboard.endpoint('get', '/api/orders/:id?x=1&y');
    const params = new URLSearchParams(url.split('?').slice(1).join('?'));
    expect(url.startsWith('/endpoints/view?')).toBe(true);
    expect([params.get('method'), params.get('path')]).toEqual(['GET', '/api/orders/:id?x=1&y']);
  });
  it('match the server', () => {
    expect(ENDPOINTS.metrics.endpoint).toBe('/api/v1/metrics/endpoint');
    expect(ENDPOINTS.metrics.errors).toBe('/api/v1/metrics/errors');
    expect(ENDPOINTS.projects.activity('p1')).toBe('/api/v1/projects/p1/activity');
  });
});
