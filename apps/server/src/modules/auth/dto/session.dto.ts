import { z } from 'zod';

export const SessionIdDto = z.object({ sessionId: z.string().regex(/^ses_[a-f0-9]{32}$/, 'Invalid session id') });
