import { z } from 'zod';

export const registerSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(60, 'Full name cannot exceed 60 characters'),
    email: z.string().trim().toLowerCase().email('Invalid email address'),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128, 'Password cannot exceed 128 characters'),
    confirmPassword: z
      .string()
      .min(10, 'Confirm password must be at least 10 characters')
      .max(128, 'Confirm password cannot exceed 128 characters'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
  deviceId: z.string().default('web'),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const googleAuthSchema = z.object({
  idToken: z.string().trim().min(20, 'Google ID token is required'),
  deviceId: z.string().default('web'),
});

export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;

export const refreshSchema = z.object({
  refreshToken: z.string().min(32, 'Invalid refresh token format'),
  deviceId: z.string().default('web'),
});

export type RefreshInput = z.infer<typeof refreshSchema>;

// Authenticated email verification: 6-digit numeric OTP code
export const verifyEmailConfirmSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'Verification code must be exactly 6 numeric digits'),
});

export type VerifyEmailConfirmInput = z.infer<typeof verifyEmailConfirmSchema>;

// Authenticated email verification request: no client-supplied email needed
export const verifyEmailRequestSchema = z.object({}).optional().default({});

export type VerifyEmailRequestInput = z.infer<typeof verifyEmailRequestSchema>;

// Password reset request: email required for lookup (anti-enumeration protected)
export const passwordResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
});

export type PasswordResetRequestInput = z.infer<typeof passwordResetRequestSchema>;

// Password reset OTP verification: email + 6-digit OTP -> issues short-lived single-use grant
export const passwordResetVerifyOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
  otp: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'Verification code must be exactly 6 numeric digits'),
});

export type PasswordResetVerifyOtpInput = z.infer<typeof passwordResetVerifyOtpSchema>;

// Password reset confirmation: consumes single-use reset grant with 10-128 char password
export const passwordResetConfirmSchema = z
  .object({
    resetAuthToken: z
      .string()
      .trim()
      .regex(/^pra_[0-9a-f]{64}$/, 'Invalid reset authorization grant token format')
      .optional(),
    token: z
      .string()
      .trim()
      .regex(/^pra_[0-9a-f]{64}$/, 'Invalid reset authorization grant token format')
      .optional(),
    newPassword: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128, 'Password cannot exceed 128 characters'),
    confirmPassword: z
      .string()
      .min(10, 'Confirm password must be at least 10 characters')
      .max(128, 'Confirm password cannot exceed 128 characters'),
  })
  .refine((data) => Boolean(data.resetAuthToken || data.token), {
    message: 'Reset authorization grant token is required',
    path: ['resetAuthToken'],
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type PasswordResetConfirmInput = z.infer<typeof passwordResetConfirmSchema>;
