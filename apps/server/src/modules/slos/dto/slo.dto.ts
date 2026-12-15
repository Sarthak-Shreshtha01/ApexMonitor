import { z } from 'zod';

const PROJECT_ID = z.string().regex(/^proj_[A-Za-z0-9_-]{16,}$/, 'Invalid projectId');
const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'] as const;

const fields = {
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['availability', 'latency']),
  method: z.preprocess((v) => (typeof v === 'string' && v ? v.toUpperCase() : (v ?? null)), z.enum(METHODS).nullable()),
  endpoint: z.preprocess((v) => (v === '' ? null : v), z.string().trim().min(1).max(512).nullable()),
  /** Percent of good requests, e.g. 99.9. */
  target: z.coerce.number().gt(0).lt(100),
  thresholdMs: z.coerce.number().int().min(1).max(300_000).nullable(),
  windowDays: z.union([z.literal(7), z.literal(30)]),
};

/** Latency objectives need a threshold; availability ones must not have one. */
const thresholdMatchesKind = (v: { kind?: string; thresholdMs?: number | null }) =>
  v.kind === undefined || (v.kind === 'latency') === (v.thresholdMs !== null && v.thresholdMs !== undefined);
const THRESHOLD_MESSAGE = { message: 'thresholdMs is required for latency objectives and not allowed otherwise', path: ['thresholdMs'] };

export const CreateSloDto = z
  .object({
    projectId: PROJECT_ID,
    ...fields,
    method: fields.method.optional().default(null),
    endpoint: fields.endpoint.optional().default(null),
    thresholdMs: fields.thresholdMs.optional().default(null),
    windowDays: z.coerce.number().pipe(fields.windowDays).default(30),
  })
  .refine(thresholdMatchesKind, THRESHOLD_MESSAGE);
export type CreateSloInput = z.infer<typeof CreateSloDto>;

/** Kind can't change (its threshold rule would); name, scope, target, threshold and window can. */
export const UpdateSloDto = z
  .object({
    name: fields.name,
    method: fields.method,
    endpoint: fields.endpoint,
    target: fields.target,
    // Only latency objectives have one, and it can't be removed.
    thresholdMs: z.coerce.number().int().min(1).max(300_000),
    windowDays: z.coerce.number().pipe(fields.windowDays),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UpdateSloInput = z.infer<typeof UpdateSloDto>;

export const SloIdParamDto = z.object({ sloId: z.coerce.number().int().positive() });
