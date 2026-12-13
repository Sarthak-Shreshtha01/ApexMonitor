import { z } from 'zod';
import { PROJECT_ROLES } from '@modules/users/dto/user.dto';

export const CreateInvitationDto = z.object({
  email: z.string().trim().email().max(255),
  role: z.enum(PROJECT_ROLES, { message: `role must be one of: ${PROJECT_ROLES.join(', ')}` }),
});

export const InvitationTokenDto = z.object({ token: z.string().min(16).max(200) });

export const InvitationParamDto = z.object({ projectId: z.string().min(1), invitationId: z.coerce.number().int().positive() });
