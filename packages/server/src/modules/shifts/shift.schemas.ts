import { z } from 'zod';

const MAX_WINDOW_DAYS = 42;
const MAX_WINDOW_MS = MAX_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const MAX_SHIFT_DURATION_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_GRACE_MS = 60 * 1000; // 60 seconds grace for network latency / clock skew

export const calendarQuerySchema = z
  .object({
    from: z.string().datetime({ message: 'from must be an ISO 8601 UTC date-time string' }),
    to: z.string().datetime({ message: 'to must be an ISO 8601 UTC date-time string' }),
    assigneeId: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const fromTime = new Date(data.from).getTime();
    const toTime = new Date(data.to).getTime();

    if (toTime < fromTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'to must be greater than or equal to from',
      });
      return;
    }

    if (toTime - fromTime > MAX_WINDOW_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'Requested calendar window exceeds the 42-day limit (PRD FR-049)',
        params: { code: 'WINDOW_TOO_LARGE' },
      });
    }
  });

export const createShiftSchema = z
  .object({
    assigneeUserId: z.string().min(1, { message: 'assigneeUserId is required' }),
    startsAt: z.string().datetime({ message: 'startsAt must be an ISO 8601 UTC date-time string' }),
    endsAt: z.string().datetime({ message: 'endsAt must be an ISO 8601 UTC date-time string' }),
    title: z.string().max(60, { message: 'title cannot exceed 60 characters' }).optional(),
    notes: z.string().max(500, { message: 'notes cannot exceed 500 characters' }).optional(),
  })
  .superRefine((data, ctx) => {
    const startTime = new Date(data.startsAt).getTime();
    const endTime = new Date(data.endsAt).getTime();
    const now = Date.now();

    if (endTime === startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'Start and end times cannot be identical (PRD FR-043)',
      });
      return;
    }

    if (endTime < startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'endsAt must be strictly after startsAt (PRD FR-043)',
      });
      return;
    }

    if (endTime - startTime > MAX_SHIFT_DURATION_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'Shift length cannot exceed 24 hours (PRD FR-043)',
      });
      return;
    }

    if (startTime < now - CLOCK_SKEW_GRACE_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startsAt'],
        message: 'A new shift cannot start in the past (PRD FR-043)',
        params: { code: 'SHIFT_IN_PAST' },
      });
    }
  });

export const updateShiftSchema = z
  .object({
    version: z.number().int().min(1, { message: 'version must be a positive integer (PRD FR-045)' }),
    assigneeUserId: z.string().min(1).optional(),
    startsAt: z.string().datetime({ message: 'startsAt must be an ISO 8601 UTC date-time string' }).optional(),
    endsAt: z.string().datetime({ message: 'endsAt must be an ISO 8601 UTC date-time string' }).optional(),
    title: z.string().max(60, { message: 'title cannot exceed 60 characters' }).nullable().optional(),
    notes: z.string().max(500, { message: 'notes cannot exceed 500 characters' }).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.startsAt && data.endsAt) {
      const startTime = new Date(data.startsAt).getTime();
      const endTime = new Date(data.endsAt).getTime();

      if (endTime === startTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endsAt'],
          message: 'Start and end times cannot be identical (PRD FR-043)',
        });
      } else if (endTime < startTime) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endsAt'],
          message: 'endsAt must be strictly after startsAt',
        });
      }

      if (endTime - startTime > MAX_SHIFT_DURATION_MS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['endsAt'],
          message: 'Shift length cannot exceed 24 hours',
        });
      }
    }
  });

export type CalendarQueryParams = z.infer<typeof calendarQuerySchema>;
export type CreateShiftInput = z.infer<typeof createShiftSchema>;
export type UpdateShiftInput = z.infer<typeof updateShiftSchema>;
