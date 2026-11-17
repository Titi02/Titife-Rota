import { z } from 'zod';

export const createTeamSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Team name must be at least 2 characters')
    .max(60, 'Team name cannot exceed 60 characters'),
});

export type CreateTeamInput = z.infer<typeof createTeamSchema>;

const inviteTokenRule = z
  .string()
  .trim()
  .min(6, 'Invalid invitation token')
  .max(256, 'Invalid invitation token')
  .refine((val) => !/\s/.test(val), {
    message: 'Invitation token cannot contain whitespace',
  });

const entityIdRule = z
  .string()
  .trim()
  .min(1, 'Invalid identifier')
  .max(128, 'Invalid identifier')
  .refine((val) => /^[A-Za-z0-9_-]+$/.test(val), {
    message: 'Invalid identifier format',
  });

const assignableRoleRule = z
  .enum(['MANAGER', 'STAFF', 'Manager', 'Staff'])
  .transform((val) => val.toUpperCase() as 'MANAGER' | 'STAFF');

export const inviteStatusValues = ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'] as const;
export type InviteStatusFilter = (typeof inviteStatusValues)[number];

export const teamIdParamsSchema = z.object({
  teamId: entityIdRule,
});

export const inviteParamsSchema = z.object({
  teamId: entityIdRule,
  inviteId: entityIdRule,
});

export const memberParamsSchema = z.object({
  teamId: entityIdRule,
  userId: entityIdRule,
});

export const createInviteSchema = z
  .object({
    channel: z.enum(['EMAIL', 'LINK']),
    email: z
      .string()
      .trim()
      .max(254, 'Email cannot exceed 254 characters')
      .email('Please enter a valid email address')
      .transform((val) => val.toLowerCase())
      .optional(),
    role: assignableRoleRule,
  })
  .superRefine((data, ctx) => {
    if (data.channel === 'EMAIL' && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Email address is required for EMAIL invitations',
      });
    }
    if (data.channel === 'LINK' && data.email !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Email address must not be provided for LINK invitations',
      });
    }
  });

export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const listInvitesQuerySchema = z.object({
  status: z.enum(inviteStatusValues).optional(),
});

export type ListInvitesQuery = z.infer<typeof listInvitesQuerySchema>;

export const updateMemberRoleSchema = z.object({
  role: assignableRoleRule,
});

export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;

export const acceptInviteSchema = z.object({
  token: inviteTokenRule,
});

export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

export const invitePreviewParamsSchema = z.object({
  token: inviteTokenRule,
});

