import { config } from '@config';
import type { Mail } from '@shared/net/mailer';
import { runUnscoped } from '@shared/tenancy/tenant-scope';
import { hashAccountToken, newAccountToken } from '@modules/auth/account.service';
import type { ProjectRole } from '@modules/users/dto/user.dto';
import { InvitationRepository, InvitationRow } from './invitation.repository';

export const INVITATION_TTL_DAYS = 7;
/** Pending invitations a project may have at once (keeps a compromised owner account from mass-mailing). */
export const MAX_OPEN_INVITATIONS = 50;

export interface Invitation {
  id: number;
  email: string;
  role: ProjectRole;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

const toInvitation = (r: InvitationRow): Invitation => ({
  id: Number(r.id),
  email: r.email,
  role: r.role,
  invitedBy: r.invited_by_name,
  expiresAt: new Date(r.expires_at).toISOString(),
  createdAt: new Date(r.created_at).toISOString(),
});

export function invitationMail(input: {
  to: string;
  inviter: string | null;
  projectName: string;
  role: ProjectRole;
  token: string;
  frontendUrl?: string;
}): Mail {
  const base = (input.frontendUrl ?? config.FRONTEND_URL).replace(/\/+$/, '');
  const who = input.inviter?.trim() || 'A teammate';
  const as = input.role === 'owner' ? 'an owner' : 'a developer';
  return {
    to: input.to,
    subject: `${who} invited you to ${input.projectName} on ApexMonitor`,
    text: [
      'Hi,',
      '',
      `${who} invited you to join the project "${input.projectName}" on ApexMonitor as ${as}.`,
      'Accept the invitation here (sign in or create an account with this email address):',
      '',
      `${base}/invite?token=${input.token}`,
      '',
      `The link works once and expires in ${INVITATION_TTL_DAYS} days.`,
      "If you weren't expecting this, ignore this email.",
    ].join('\n'),
  };
}

/** Invitations by email (P4a): owners invite an address; whoever holds that address accepts. */
export class InvitationService {
  constructor(private repo = new InvitationRepository()) {}

  /** Owner only (route guard). Re-inviting the same address replaces the old link. */
  async invite(projectId: string, inviterId: string, email: string, role: ProjectRole): Promise<Invitation> {
    if (await this.repo.isMember(projectId, email)) throw new Error('ALREADY_MEMBER');
    if ((await this.repo.countOpen(projectId)) >= MAX_OPEN_INVITATIONS) throw new Error('TOO_MANY_INVITATIONS');
    const { projectName, inviterName } = await this.repo.names(projectId, inviterId);
    const { token, hash } = newAccountToken();
    const row = await this.repo.create({
      projectId,
      email,
      role,
      invitedBy: inviterId,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 3600 * 1000),
      mail: invitationMail({ to: email, inviter: inviterName, projectName, role, token }),
    });
    return toInvitation(row);
  }

  async list(projectId: string): Promise<Invitation[]> {
    return (await this.repo.listOpen(projectId)).map(toInvitation);
  }

  async revoke(projectId: string, id: number): Promise<void> {
    if (!(await this.repo.revoke(projectId, id))) throw new Error('INVITATION_NOT_FOUND');
  }

  /** What the invite page shows before accepting. The token holder already has the email it went to. */
  async peek(token: string) {
    const row = await runUnscoped(() => this.repo.peek(hashAccountToken(token)));
    if (!row) throw new Error('INVALID_INVITATION');
    return {
      projectName: row.project_name,
      email: row.email,
      role: row.role,
      invitedBy: row.invited_by_name,
      expiresAt: new Date(row.expires_at).toISOString(),
    };
  }

  async accept(token: string, userId: string): Promise<{ projectId: string; projectName: string; role: ProjectRole }> {
    const result = await runUnscoped(() => this.repo.accept(hashAccountToken(token), { id: userId }));
    if (result.status === 'wrong_email') throw new Error('INVITATION_EMAIL_MISMATCH');
    if (result.status !== 'accepted') throw new Error('INVALID_INVITATION');
    return { projectId: result.projectId, projectName: result.projectName, role: result.role };
  }
}
