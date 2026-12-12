export type ComponentStatus = 'operational' | 'degraded' | 'down';

export interface StatusComponent {
  id: string;
  name: string;
  status: ComponentStatus;
}

export interface PublicStatus {
  status: ComponentStatus;
  updatedAt: string;
  components: StatusComponent[];
}

/** Public endpoint (no sign-in): GET {API}/status. */
export async function fetchPublicStatus(baseUrl = process.env.NEXT_PUBLIC_API_URL ?? ''): Promise<PublicStatus> {
  const res = await fetch(`${baseUrl}/status`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Status request failed (${res.status})`);
  return ((await res.json()) as { data: PublicStatus }).data;
}

export const STATUS_TEXT: Record<ComponentStatus, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  down: 'Outage',
};

/** The banner: what a visitor should take away from the whole page. */
export function headline(status: PublicStatus | undefined, unreachable: boolean): { tone: ComponentStatus; text: string } {
  if (unreachable) return { tone: 'down', text: 'The API is not answering. We are looking into it.' };
  if (!status) return { tone: 'operational', text: 'Checking…' };
  if (status.status === 'operational') return { tone: 'operational', text: 'All systems operational' };
  const affected = status.components.filter((c) => c.status !== 'operational').map((c) => c.name.toLowerCase());
  const what = affected.length ? affected.join(', ') : 'some systems';
  return status.status === 'down'
    ? { tone: 'down', text: `Outage: ${what}` }
    : { tone: 'degraded', text: `Degraded: ${what}. Data may arrive or alert late.` };
}
