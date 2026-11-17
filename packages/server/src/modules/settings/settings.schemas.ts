/**
 * Rota Server — User Settings, Devices & Account Management Schemas
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128 to FR-139), Section 10.3 & Section 10.4
 */

import { z } from 'zod';

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Validates whether a given string is a valid IANA time zone identifier.
 * Uses the runtime's standard Intl implementation.
 */
export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.trim().length === 0) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates quiet hours start and end times.
 * Rejects identical start and end times (FR-136). Overnight windows crossing midnight are valid.
 */
export function isValidQuietHoursWindow(start: string, end: string): boolean {
  if (!TIME_REGEX.test(start) || !TIME_REGEX.test(end)) {
    return false;
  }
  return start !== end;
}

export const quietHoursInputSchema = z
  .object({
    enabled: z.boolean().optional(),
    start: z.string().regex(TIME_REGEX, 'Start time must be in HH:mm format').optional(),
    end: z.string().regex(TIME_REGEX, 'End time must be in HH:mm format').optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.start !== undefined && val.end !== undefined) {
      if (val.start === val.end) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['end'],
          message: 'Quiet hours start time cannot equal end time',
          params: { code: 'QUIET_HOURS_INVALID', status: 422 },
        });
      }
    }
  });

export const notifyInputSchema = z
  .object({
    shifts: z.boolean().optional(),
    swaps: z.boolean().optional(),
    billing: z.boolean().optional(),
  })
  .strict();

export const updateSettingsSchema = z
  .object({
    timeZone: z
      .string()
      .superRefine((val, ctx) => {
        if (!isValidIanaTimeZone(val)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Invalid IANA time zone identifier',
            params: { code: 'INVALID_TIME_ZONE', status: 422 },
          });
        }
      })
      .optional(),
    language: z.enum(['en'], {
      errorMap: () => ({ message: 'Language must be en in v1' }),
    }).optional(),
    theme: z.enum(['LIGHT', 'DARK', 'SYSTEM']).optional(),
    quietHours: quietHoursInputSchema.optional(),
    notify: notifyInputSchema.optional(),
    // Allow flat property fallbacks
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: z.string().regex(TIME_REGEX).optional(),
    quietHoursEnd: z.string().regex(TIME_REGEX).optional(),
    notifyShifts: z.boolean().optional(),
    notifySwaps: z.boolean().optional(),
    notifyBilling: z.boolean().optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.quietHoursStart !== undefined && val.quietHoursEnd !== undefined) {
      if (val.quietHoursStart === val.quietHoursEnd) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['quietHoursEnd'],
          message: 'Quiet hours start time cannot equal end time',
          params: { code: 'QUIET_HOURS_INVALID', status: 422 },
        });
      }
    }
  });

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

export const deviceIdParamSchema = z.object({
  deviceId: z
    .string()
    .trim()
    .min(1, 'Device ID cannot be empty')
    .max(128, 'Device ID cannot exceed 128 characters'),
});

export const registerDeviceSchema = z
  .object({
    expoPushToken: z
      .string()
      .max(256)
      .nullable()
      .optional()
      .superRefine((val, ctx) => {
        if (val !== undefined && val !== null) {
          if (val.trim().length === 0) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Expo push token cannot be an empty string',
              params: { code: 'INVALID_PUSH_TOKEN', status: 422 },
            });
          }
        }
      }),
    platform: z.string().trim().min(1, 'Platform is required').max(64),
    appVersion: z.string().trim().min(1, 'App version is required').max(64),
  })
  .strict();

export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128).optional(),
    newPassword: z
      .string()
      .min(10, 'Password must be between 10 and 128 characters')
      .max(128, 'Password must be between 10 and 128 characters'),
  })
  .strict();

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

