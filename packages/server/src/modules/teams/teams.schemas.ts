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

/**
 * Profile completion (Google sign-in): two name parts that become the single
 * authoritative `displayName`. Permissive but safe: allows Unicode letters and
 * marks, spaces, hyphens, and apostrophes; rejects empty/whitespace-only input.
 * The combined name must respect the existing 60-character displayName bound.
 */
const personNamePartRule = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(60, 'Name cannot exceed 60 characters')
  .refine((val) => /^[\p{L}\p{M}'’\-. ]+$/u.test(val), {
    message: 'Name can only contain letters, spaces, hyphens, and apostrophes',
  });

export const completeProfileSchema = z
  .object({
    firstName: personNamePartRule,
    lastName: personNamePartRule,
  })
  .superRefine((data, ctx) => {
    const combined = `${data.firstName} ${data.lastName}`.trim();
    if (combined.length > 60) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lastName'],
        message: 'Full name cannot exceed 60 characters',
      });
    }
  });

export type CompleteProfileInput = z.infer<typeof completeProfileSchema>;

