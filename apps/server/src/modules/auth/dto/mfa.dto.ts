import { z } from 'zod';

/** An authenticator code (6 digits) or a recovery code (xxxxx-xxxxx). */
const Code = z.string().trim().min(6, 'Enter the 6-digit code or a recovery code').max(32);

export const MfaLoginDto = z.object({ mfaToken: z.string().min(16).max(200), code: Code });
export const MfaCodeDto = z.object({ code: Code });
