import { z } from 'zod';

export const CreateProjectDto = z.object({
  name: z.string().trim().min(2).max(100),
});

/** PATCH /projects/:projectId: the same naming rules as creating one. */
export const RenameProjectDto = CreateProjectDto;

export type CreateProjectRequest = z.infer<typeof CreateProjectDto>;

/** Who should pay for the project: a user id of one of its owners. */
export const BillingOwnerDto = z.object({ userId: z.string().trim().min(1).max(64) });
