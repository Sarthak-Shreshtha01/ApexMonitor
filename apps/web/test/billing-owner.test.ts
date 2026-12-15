import { describe, expect, it } from 'vitest';
import { billingOwnerChoices, memberLockReason } from '@/features/settings/model/billing-owner';
import { ENDPOINTS } from '@/shared/api/endpoints';
import type { ProjectMember } from '@/features/settings/api/team.service';

const m = (userId: string, role: 'owner' | 'developer'): ProjectMember => ({
  userId,
  name: userId,
  email: `${userId}@x`,
  role,
  createdAt: '',
});
const members = [m('payer', 'owner'), m('partner', 'owner'), m('third', 'owner'), m('dev', 'developer')];

describe('billing owner (KI-7)', () => {
  it('the payer may move it to any owner, never a developer', () => {
    const ids = billingOwnerChoices({ ownerUserId: 'payer', role: 'owner' }, members, 'payer').map((x) => x.userId);
    expect(ids).toEqual(['payer', 'partner', 'third']);
  });

  it('another owner may only take it onto their own plan', () => {
    const ids = billingOwnerChoices({ ownerUserId: 'payer', role: 'owner' }, members, 'partner').map((x) => x.userId);
    expect(ids).toEqual(['payer', 'partner']);
  });

  it('nothing to choose for developers, a sole owner, or before the profile loads', () => {
    expect(billingOwnerChoices({ ownerUserId: 'payer', role: 'developer' }, members, 'dev')).toEqual([]);
    expect(billingOwnerChoices({ ownerUserId: 'payer', role: 'owner' }, [m('payer', 'owner'), m('dev', 'developer')], 'payer')).toEqual([]);
    expect(billingOwnerChoices({ ownerUserId: 'payer', role: 'owner' }, members, undefined)).toEqual([]);
  });

  it('the payer is locked in the team list until billing moves', () => {
    const ctx = { canManage: true, ownerCount: 3, billingOwnerId: 'payer' };
    expect(memberLockReason({ userId: 'payer', role: 'owner' }, ctx)).toMatch(/Pays for this project/);
    expect(memberLockReason({ userId: 'partner', role: 'owner' }, ctx)).toBeNull();
    expect(memberLockReason({ userId: 'partner', role: 'owner' }, { ...ctx, ownerCount: 1 })).toMatch(/at least one owner/);
    // A sole owner who also pays: the owner rule explains it best.
    expect(memberLockReason({ userId: 'payer', role: 'owner' }, { ...ctx, ownerCount: 1 })).toMatch(/at least one owner/);
    expect(memberLockReason({ userId: 'dev', role: 'developer' }, { ...ctx, canManage: false })).toMatch(/Only project owners/);
  });

  it('endpoint matches the server', () => {
    expect(ENDPOINTS.projects.billingOwner('p1')).toBe('/api/v1/projects/p1/billing-owner');
  });
});
