import type { ProjectMember } from '@/features/settings/api/team.service';

/**
 * Who `me` may bill the project to, mirroring the API (KI-7): only owners can pay; the current
 * payer can hand it to any owner; another owner can only take it onto their own plan.
 * Empty when `me` can't change it.
 */
export function billingOwnerChoices(
  project: { ownerUserId: string; role: string },
  members: ProjectMember[],
  me: string | undefined,
): ProjectMember[] {
  if (!me || project.role !== 'owner') return [];
  const owners = members.filter((m) => m.role === 'owner');
  const choices = project.ownerUserId === me ? owners : owners.filter((m) => m.userId === me || m.userId === project.ownerUserId);
  return choices.length > 1 ? choices : [];
}

/** Why a member's role can't change or they can't be removed, or null when it can. */
export function memberLockReason(
  member: { userId: string; role: string },
  ctx: { canManage: boolean; ownerCount: number; billingOwnerId: string | undefined },
): string | null {
  if (!ctx.canManage) return 'Only project owners can change members.';
  if (member.role === 'owner' && ctx.ownerCount <= 1) return 'A project needs at least one owner. Make someone else an owner first.';
  if (member.role === 'owner' && ctx.billingOwnerId === member.userId) {
    return 'Pays for this project. Move billing to another owner first (Project → Billed to).';
  }
  return null;
}
