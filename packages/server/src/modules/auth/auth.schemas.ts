import { z } from 'zod';

export const registerSchema = z
  .object({
    displayName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(60, 'Full name cannot exceed 60 characters'),
    email: z.string().trim().toLowerCase().email('Invalid email address'),
    password: z.string().min(10, 'Password must be at least 10 characters').max(128, 'Password cannot exceed 128 characters'),
    confirmPassword: z.string().min(10, 'Confirm password must be at least 10 characters').max(128, 'Confirm password cannot exceed 128 characters'),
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

export const verifyEmailConfirmSchema = z.object({
  token: z
    .string()
    .min(35, 'Invalid verification token')
    .refine((token) => token.startsWith('ev_'), {
      message: 'Invalid verification token format: missing ev_ purpose prefix',
    }),
});

export type VerifyEmailConfirmInput = z.infer<typeof verifyEmailConfirmSchema>;

export const verifyEmailRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
});

export type VerifyEmailRequestInput = z.infer<typeof verifyEmailRequestSchema>;

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Invalid email address'),
});

export type PasswordResetRequestInput = z.infer<typeof passwordResetRequestSchema>;

export const passwordResetConfirmSchema = z
  .object({
    token: z.string().min(32, 'Invalid reset token format'),
    newPassword: z.string().min(10, 'Password must be at least 10 characters').max(128, 'Password cannot exceed 128 characters'),
    confirmPassword: z.string().min(10, 'Confirm password must be at least 10 characters').max(128, 'Confirm password cannot exceed 128 characters'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type PasswordResetConfirmInput = z.infer<typeof passwordResetConfirmSchema>;
