import { z } from 'zod';

export const CreateProjectDto = z.object({
  name: z.string().trim().min(2).max(100),
});

/** PATCH /projects/:projectId: the same naming rules as creating one. */
export const RenameProjectDto = CreateProjectDto;

export type CreateProjectRequest = z.infer<typeof CreateProjectDto>;

/** Who should pay for the project: a user id of one of its owners. */
export const BillingOwnerDto = z.object({ userId: z.string().trim().min(1).max(64) });

export const ActivityQueryDto = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
