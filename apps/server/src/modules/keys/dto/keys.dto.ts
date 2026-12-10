import { z } from 'zod';

export const ListKeysQueryDto = z.object({
  projectId: z.string().min(1).optional(),
});

export const KeysStatsQueryDto = z.object({
  projectId: z.string().min(1).optional(),
  timeframe: z.enum(['1h', '6h', '24h', '7d', '30d']).optional().default('24h'),
});

export const CreateKeyDto = z.object({
  projectId: z.string().min(1),
  label: z.string().trim().min(1).max(100),
});

/** Old POST /auth/keys body: label was optional there (ADR-0007). */
export const CreateLegacyKeyDto = z.object({
  projectId: z.string().min(1),
  label: z.string().trim().min(1).max(100).optional(),
});

const httpOrigin = (value: string): string | null => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
};

/** A site origin such as https://app.example.com; stored normalised (lower-case host, no path). */
const origin = z
  .string()
  .trim()
  .refine((value) => httpOrigin(value) !== null, 'Must be an http(s) origin, e.g. https://app.example.com')
  .transform((value) => httpOrigin(value) as string);

export const CreateRumKeyDto = z.object({
  projectId: z.string().min(1),
  label: z.string().trim().min(1).max(100).optional(),
  /** Empty or missing: the key is accepted from any origin. */
  allowedOrigins: z.array(origin).max(50).optional().default([]),
});

export const ListRumKeysQueryDto = z.object({
  projectId: z.string().min(1),
});

export const RevokeKeyQueryDto = z.object({
  projectId: z.string().min(1),
});

export type ListKeysQuery = z.infer<typeof ListKeysQueryDto>;
export type KeysStatsQuery = z.infer<typeof KeysStatsQueryDto>;
export type CreateKeyInput = z.infer<typeof CreateKeyDto>;
export type RevokeKeyQuery = z.infer<typeof RevokeKeyQueryDto>;
export type ListRumKeysQuery = z.infer<typeof ListRumKeysQueryDto>;
export type CreateRumKeyInput = z.infer<typeof CreateRumKeyDto>;
