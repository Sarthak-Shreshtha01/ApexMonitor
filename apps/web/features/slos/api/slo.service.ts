import { apiClient } from '@/shared/api/apiClient';
import { ENDPOINTS } from '@/shared/api/endpoints';

export type SloKind = 'availability' | 'latency';
export type SloState = 'healthy' | 'at_risk' | 'breached' | 'no_data';

export interface SloStatus {
  sli: number | null;
  total: number;
  bad: number;
  allowedBad: number;
  budgetRemaining: number | null;
  burnRate1h: number | null;
  burnRate6h: number | null;
  state: SloState;
  daily: { day: string; total: number; bad: number; budgetRemaining: number | null }[];
}

export interface Slo {
  id: number;
  projectId: string;
  name: string;
  kind: SloKind;
  method: string | null;
  endpoint: string | null;
  target: number;
  thresholdMs: number | null;
  windowDays: 7 | 30;
  createdAt: string;
  updatedAt: string;
  status: SloStatus;
}

export interface SloInput {
  name: string;
  kind: SloKind;
  method: string | null;
  endpoint: string | null;
  target: number;
  thresholdMs: number | null;
  windowDays: 7 | 30;
}

export const sloService = {
  list: async (projectId: string): Promise<Slo[]> =>
    (await apiClient.get<{ slos: Slo[] }>(ENDPOINTS.slos.root, { params: { projectId } })).data.slos,
  create: async (projectId: string, input: SloInput): Promise<Slo> =>
    (await apiClient.post<{ slo: Slo }>(ENDPOINTS.slos.root, { projectId, ...input })).data.slo,
  update: async (projectId: string, id: number, input: Partial<SloInput>): Promise<Slo> =>
    (await apiClient.patch<{ slo: Slo }>(ENDPOINTS.slos.item(id), input, { params: { projectId } })).data.slo,
  remove: async (projectId: string, id: number): Promise<void> => {
    await apiClient.delete(ENDPOINTS.slos.item(id), { params: { projectId } });
  },
};
