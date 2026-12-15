import { z } from 'zod';

const PROJECT_ID = z.string().regex(/^proj_[A-Za-z0-9_-]{16,}$/, 'Invalid projectId');
export const MAX_INCIDENT_HOURS = 24;

/** An incident window (at most a day, within log retention); the baseline is computed from it. */
export const AnalysisQueryDto = z
  .object({
    projectId: PROJECT_ID,
    from: z.coerce.date(),
    to: z.coerce.date(),
    method: z
      .string()
      .transform((v) => v.toUpperCase())
      .pipe(z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']))
      .optional(),
    endpoint: z.string().trim().min(1).max(512).optional(),
  })
  .refine((q) => q.to.getTime() > q.from.getTime(), { message: '`to` must be after `from`', path: ['to'] })
  .refine((q) => q.to.getTime() - q.from.getTime() <= MAX_INCIDENT_HOURS * 3_600_000, {
    message: `An incident window is at most ${MAX_INCIDENT_HOURS} hours`,
    path: ['from'],
  });
export type AnalysisQuery = z.infer<typeof AnalysisQueryDto>;
