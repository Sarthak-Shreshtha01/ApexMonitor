import { z } from 'zod';

/** GSTIN: 2-digit state code, PAN, entity number, Z, check character. */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const BillingProfileDto = z
  .object({
    legalName: z.string().trim().min(2).max(200),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || GSTIN_PATTERN.test(v), 'Not a valid GSTIN'),
    address: optionalText(500),
    stateCode: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^\d{2}$/.test(v), 'Two-digit GST state code'),
  })
  // A GSTIN starts with its state code; take it from there so the two can't disagree.
  .transform((p) => ({ ...p, stateCode: p.gstin ? p.gstin.slice(0, 2) : p.stateCode }));

export const InvoiceParamDto = z.object({ number: z.string().regex(/^[A-Z]{1,3}\/\d{2}-\d{2}\/\d{6}$/) });

/** PhonePe AutoPay webhook envelope; everything else is read loosely (their advice). */
export const AutopayWebhookDto = z
  .object({
    event: z.string().max(100).optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
