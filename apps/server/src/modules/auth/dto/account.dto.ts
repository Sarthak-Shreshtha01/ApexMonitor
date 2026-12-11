import { z } from 'zod';

/** Link tokens are 32 random bytes in base64url (43 characters). */
const Token = z.string().trim().min(20).max(200);

export const ForgotPasswordDto = z.object({ email: z.string().trim().email().max(255) });

export const ResetTokenDto = z.object({ token: Token });

export const ResetPasswordDto = z.object({
  token: Token,
  // same rules as sign-up
  password: z.string().min(8).max(100),
});

export const VerifyEmailDto = z.object({ token: Token });
