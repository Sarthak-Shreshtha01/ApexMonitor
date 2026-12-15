import type { ActivityEvent } from '@/features/metrics/api/explorer.service';

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** One plain sentence per audit event ("created the API key “ci”"), without the actor. */
export function describeActivity(e: ActivityEvent, nameOf: (userId: string) => string | undefined = () => undefined): string {
  const m = e.metadata ?? {};
  const label = str(m.label) ?? str(m.name);
  const who = (id: unknown) => (typeof id === 'string' ? (nameOf(id) ?? 'another member') : 'a member');
  switch (e.action) {
    case 'project.created':
      return `created the project${label ? ` “${label}”` : ''}`;
    case 'project.renamed':
      return `renamed the project from “${str(m.from) ?? '?'}” to “${str(m.to) ?? '?'}”`;
    case 'project.billing_owner_changed':
      return `moved billing from ${who(m.from)} to ${who(m.to)}`;
    case 'project.member_added':
      return `added ${str(m.email) ?? who(e.resourceId)}${str(m.role) ? ` as ${m.role}` : ''}`;
    case 'project.member_role_updated':
      return `changed ${str(m.email) ?? who(e.resourceId)}'s role${str(m.role) ? ` to ${m.role}` : ''}`;
    case 'project.member_removed':
      return `removed ${str(m.email) ?? who(e.resourceId)} from the project`;
    case 'key.created':
      return `created the API key${label ? ` “${label}”` : ''}`;
    case 'key.revoked':
      return `revoked an API key${label ? ` (“${label}”)` : ''}`;
    case 'rum_key.created':
      return `created a browser key${label ? ` “${label}”` : ''}`;
    case 'rum_key.revoked':
      return 'revoked a browser key';
    case 'alert_rule.created':
      return `created the alert “${label ?? 'rule'}”`;
    case 'alert_rule.updated':
      return `changed the alert “${label ?? 'rule'}”`;
    case 'alert_rule.deleted':
      return `deleted an alert${label ? ` (“${label}”)` : ''}`;
    case 'slo.created':
      return `created the objective “${label ?? 'SLO'}”${typeof m.target === 'number' ? ` (${m.target}%)` : ''}`;
    case 'slo.updated':
      return `changed the objective “${label ?? 'SLO'}”`;
    case 'slo.deleted':
      return `deleted the objective “${label ?? 'SLO'}”`;
    case 'remediation.dry_run':
      return `would have called the remediation hook for “${label ?? 'an alert'}”${str(m.host) ? ` (${m.host})` : ''} (dry run)`;
    case 'remediation.succeeded':
      return `called the remediation hook for “${label ?? 'an alert'}”${str(m.host) ? ` at ${m.host}` : ''}`;
    case 'remediation.failed':
      return `could not call the remediation hook for “${label ?? 'an alert'}”${str(m.error) ? `: ${m.error}` : ''}`;
    case 'project.member_invited':
      return `invited ${str(m.email) ?? 'someone'}${str(m.role) ? ` as ${m.role}` : ''}`;
    case 'project.invitation_revoked':
      return 'cancelled an invitation';
    case 'project.member_joined':
      return `joined the project from an invitation${str(m.role) ? ` as ${m.role}` : ''}`;
    default:
      return e.action.replace(/[._]/g, ' ');
  }
}

/** The kind of change, for the filter and the icon. */
export function activityCategory(action: string): 'keys' | 'team' | 'alerts' | 'billing' | 'project' | 'other' {
  if (action.startsWith('key.') || action.startsWith('rum_key.')) return 'keys';
  if (action.startsWith('project.member') || action.startsWith('project.invitation')) return 'team';
  if (action.startsWith('alert_rule.') || action.startsWith('slo.') || action.startsWith('remediation.')) return 'alerts';
  if (action.includes('billing')) return 'billing';
  if (action.startsWith('project.')) return 'project';
  return 'other';
}
