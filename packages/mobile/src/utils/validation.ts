/**
 * Rota Mobile — Authentication Form Validation Utilities
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12
 * Rule: Strictly mirrors server-side Zod validation rules (packages/server/src/modules/auth/auth.schemas.ts)
 */

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface RegistrationInput {
  displayName: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export interface RegistrationErrors {
  displayName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

export interface SignInErrors {
  email?: string;
  password?: string;
}

export interface PasswordRequirement {
  id: 'lowercase' | 'uppercase' | 'number' | 'special' | 'length';
  label: string;
  isMet: boolean;
}

// RFC-compliant email regex ensuring standard user@domain.tld structure with TLD >= 2 characters
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const MAX_EMAIL_LENGTH = 254;
export const MIN_TEAM_NAME_LENGTH = 2;
export const MAX_TEAM_NAME_LENGTH = 60;
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

/**
 * Standardized required-field error message generator.
 * Format: "{label} Field Cannot Be Empty"
 */
export function getRequiredFieldError(label: string): string {
  return `${label} Field Cannot Be Empty`;
}

/**
 * Checks if a string input is empty or whitespace-only after trimming.
 */
export function isFieldEmpty(value: string | undefined | null): boolean {
  return !value || value.trim().length === 0;
}

/**
 * Validates a single Name field.
 * Allows letters and spaces between words; rejects numbers and special characters.
 */
export function validateName(name: string): ValidationResult {
  if (isFieldEmpty(name)) {
    return { valid: false, error: getRequiredFieldError('Name') };
  }
  if (/[^a-zA-Z\s]/.test(name)) {
    return { valid: false, error: 'Name Must Use Only Letters' };
  }
  return { valid: true };
}

/**
 * Validates Full Name for registration:
 * - Allowed: alphabetic characters and spaces between words.
 * - Prohibited characters (numbers, special chars) trigger "Full Name Must Use Only Letters".
 * - When checkWords=true (on blur / submit): requires at least two words containing letters.
 *   A trailing space alone does not satisfy the second word requirement.
 * - Allows three or more words without arbitrary maximum.
 * - Enforces backend 2-60 character bounds.
 */
export function validateFullName(fullName: string, checkWords: boolean = true): ValidationResult {
  if (isFieldEmpty(fullName)) {
    return { valid: false, error: getRequiredFieldError('Full Name') };
  }

  // Real-time prohibited character check (reject numbers and symbols)
  if (/[^a-zA-Z\s]/.test(fullName)) {
    return { valid: false, error: 'Full Name Must Use Only Letters' };
  }

  const trimmed = fullName.trim();

  if (trimmed.length < 2) {
    return { valid: false, error: 'Full name must be at least 2 characters' };
  }

  if (trimmed.length > 60) {
    return { valid: false, error: 'Full name cannot exceed 60 characters' };
  }

  if (checkWords) {
    const words = trimmed.split(/\s+/).filter((word) => word.length > 0);
    if (words.length < 2) {
      return { valid: false, error: 'Full Name Must Contain At Least Two Words' };
    }
  }

  return { valid: true };
}

/**
 * Validates a single profile name part (first or last name) for Google profile
 * completion. Permissive: supports Unicode letters and marks, spaces, hyphens,
 * and apostrophes. Rejects empty/whitespace-only input and enforces a 60-char cap.
 */
export function validateProfileName(name: string, label: string): ValidationResult {
  if (isFieldEmpty(name)) {
    return { valid: false, error: getRequiredFieldError(label) };
  }
  const trimmed = name.trim();
  if (trimmed.length > 60) {
    return { valid: false, error: `${label} cannot exceed 60 characters` };
  }
  if (!/^[\p{L}\p{M}'’\-. ]+$/u.test(trimmed)) {
    return {
      valid: false,
      error: `${label} can only contain letters, spaces, hyphens, and apostrophes`,
    };
  }
  return { valid: true };
}

/**
 * Validates email address:
 * - Returns "Email Field Cannot Be Empty" when empty/whitespace.
 * - Returns "Enter A Valid Email Address" when format is incomplete or invalid.
 */
export function validateEmail(email: string): ValidationResult {
  if (isFieldEmpty(email)) {
    return { valid: false, error: getRequiredFieldError('Email') };
  }
  const trimmed = email.trim();
  if (trimmed.length > MAX_EMAIL_LENGTH) {
    return { valid: false, error: `Email cannot exceed ${MAX_EMAIL_LENGTH} characters` };
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return { valid: false, error: 'Enter A Valid Email Address' };
  }
  return { valid: true };
}

/**
 * Returns all password requirements evaluated against the given password.
 * The minimum-length requirement (>= 10 chars) is placed LAST so that
 * unmet requirements consistently display length at the end.
 */
export function getPasswordRequirements(password: string): PasswordRequirement[] {
  return [
    {
      id: 'lowercase',
      label: 'At least one lowercase letter',
      isMet: /[a-z]/.test(password),
    },
    {
      id: 'uppercase',
      label: 'At least one uppercase letter',
      isMet: /[A-Z]/.test(password),
    },
    {
      id: 'number',
      label: 'At least one number',
      isMet: /[0-9]/.test(password),
    },
    {
      id: 'special',
      label: 'At least one special character',
      isMet: /[^a-zA-Z0-9]/.test(password),
    },
    {
      id: 'length',
      label: 'At least 10 characters',
      isMet: password.length >= 10 && password.length <= 128,
    },
  ];
}

/**
 * Returns only the unmet password requirements in order, with length guaranteed to be last.
 */
export function getUnmetPasswordRequirements(password: string): PasswordRequirement[] {
  return getPasswordRequirements(password).filter((req) => !req.isMet);
}

/**
 * Checks if the password satisfies all 5 strength & length requirements.
 */
export function isPasswordStrong(password: string): boolean {
  return getPasswordRequirements(password).every((req) => req.isMet);
}

/**
 * Validates registration password:
 * - Checks non-empty ("Password Field Cannot Be Empty").
 * - Enforces lowercase, uppercase, number, special char, and length 10-128.
 */
export function validateRegistrationPassword(password: string): ValidationResult {
  if (isFieldEmpty(password)) {
    return { valid: false, error: getRequiredFieldError('Password') };
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters`,
    };
  }

  const unmet = getUnmetPasswordRequirements(password);
  if (unmet.length > 0) {
    return { valid: false, error: unmet[0].label };
  }

  return { valid: true };
}

/**
 * Validates confirm password against password:
 * - Checks non-empty ("Confirm Password Field Cannot Be Empty").
 * - Enforces exact equality ("Passwords do not match").
 */
export function validateConfirmPassword(password: string, confirmPassword: string): ValidationResult {
  if (isFieldEmpty(confirmPassword)) {
    return { valid: false, error: getRequiredFieldError('Confirm Password') };
  }
  if (password !== confirmPassword) {
    return { valid: false, error: 'Passwords do not match' };
  }
  return { valid: true };
}

/**
 * Validates entire registration form on submission.
 */
export function validateRegistration(input: RegistrationInput): {
  valid: boolean;
  errors: RegistrationErrors;
} {
  const errors: RegistrationErrors = {};

  const nameRes = validateFullName(input.displayName, true);
  if (!nameRes.valid) {
    errors.displayName = nameRes.error;
  }

  const emailRes = validateEmail(input.email);
  if (!emailRes.valid) {
    errors.email = emailRes.error;
  }

  const passRes = validateRegistrationPassword(input.password);
  if (!passRes.valid) {
    errors.password = passRes.error;
  }

  const confirmRes = validateConfirmPassword(input.password, input.confirmPassword);
  if (!confirmRes.valid) {
    errors.confirmPassword = confirmRes.error;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Validates sign-in password: required only.
 * Does NOT enforce registration strength rules to prevent locking out existing accounts.
 */
export function validateSignInPassword(password: string): ValidationResult {
  if (isFieldEmpty(password)) {
    return { valid: false, error: getRequiredFieldError('Password') };
  }
  return { valid: true };
}

/**
 * Validates entire sign-in form on submission.
 */
export function validateSignIn(input: SignInInput): {
  valid: boolean;
  errors: SignInErrors;
} {
  const errors: SignInErrors = {};

  const emailRes = validateEmail(input.email);
  if (!emailRes.valid) {
    errors.email = emailRes.error;
  }

  const passRes = validateSignInPassword(input.password);
  if (!passRes.valid) {
    errors.password = passRes.error;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Validates team workspace creation name (PRD FR-018, Section 10.3: 2 to 60 characters).
 */
export function validateTeamCreation(name: string): ValidationResult {
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, error: 'Team workspace name is required' };
  }
  if (trimmed.length < MIN_TEAM_NAME_LENGTH) {
    return { valid: false, error: `Team name must be at least ${MIN_TEAM_NAME_LENGTH} characters` };
  }
  if (trimmed.length > MAX_TEAM_NAME_LENGTH) {
    return { valid: false, error: `Team name cannot exceed ${MAX_TEAM_NAME_LENGTH} characters` };
  }
  return { valid: true };
}

/**
 * Validates a canonical raw invitation token (`<teamId>.<secret>`) before lookup/acceptance.
 * Rejects unparsed URLs, whitespace, and malformed tokens so callers cannot accidentally
 * send full URLs as path parameters.
 */
export function validateInviteToken(token: string): ValidationResult {
  if (isFieldEmpty(token)) {
    return { valid: false, error: getRequiredFieldError('Invitation Token') };
  }
  const trimmed = token.trim();
  if (trimmed.length < 6) {
    return { valid: false, error: 'Invitation token appears incomplete' };
  }
  if (/\s/.test(trimmed)) {
    return { valid: false, error: 'Invitation token cannot contain whitespace' };
  }
  if (
    trimmed.length > 256 ||
    !/^[A-Za-z0-9._-]+$/.test(trimmed)
  ) {
    return { valid: false, error: 'Enter a valid invitation link or token' };
  }
  const dotIdx = trimmed.indexOf('.');
  if (
    dotIdx <= 0 ||
    dotIdx !== trimmed.lastIndexOf('.') ||
    dotIdx === trimmed.length - 1
  ) {
    return { valid: false, error: 'Enter a valid invitation link or token' };
  }
  return { valid: true };
}

/**
 * Validates email verification token (starts with 'ev_' and length >= 35).
 */
export function validateVerificationToken(token: string): ValidationResult {
  if (isFieldEmpty(token)) {
    return { valid: false, error: getRequiredFieldError('Verification Token') };
  }
  const trimmed = token.trim();
  if (!trimmed.startsWith('ev_')) {
    return { valid: false, error: 'Invalid verification token: must start with ev_' };
  }
  if (trimmed.length < 35) {
    return { valid: false, error: 'Verification token must be at least 35 characters' };
  }
  return { valid: true };
}

/**
 * Validates password reset token format (length >= 32).
 */
export function validateResetToken(token: string): ValidationResult {
  if (isFieldEmpty(token)) {
    return { valid: false, error: getRequiredFieldError('Reset Token') };
  }
  const trimmed = token.trim();
  if (trimmed.length < 32) {
    return { valid: false, error: 'Reset token must be at least 32 characters' };
  }
  return { valid: true };
}

/**
 * Validates entire password reset form on submission.
 */
export function validatePasswordResetForm(input: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}): {
  valid: boolean;
  errors: { token?: string; newPassword?: string; confirmPassword?: string };
} {
  const errors: { token?: string; newPassword?: string; confirmPassword?: string } = {};

  const tokenRes = validateResetToken(input.token);
  if (!tokenRes.valid) {
    errors.token = tokenRes.error;
  }

  const passRes = validateRegistrationPassword(input.newPassword);
  if (!passRes.valid) {
    errors.newPassword = passRes.error;
  }

  const confirmRes = validateConfirmPassword(input.newPassword, input.confirmPassword);
  if (!confirmRes.valid) {
    errors.confirmPassword = confirmRes.error;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * ============================================================================
 * Shift & Scheduling Validation Utilities
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 & Section 10.1
 * Mirrors server Zod rules in packages/server/src/modules/shifts/shift.schemas.ts
 * ============================================================================
 */

export const MAX_SHIFT_TITLE_LENGTH = 60;
export const MAX_SHIFT_NOTES_LENGTH = 500;
export const MAX_SHIFT_DURATION_HOURS = 24;
export const MAX_SHIFT_DURATION_MS = MAX_SHIFT_DURATION_HOURS * 60 * 60 * 1000;
export const CLOCK_SKEW_GRACE_MS = 60 * 1000;

export interface ShiftValidationErrors {
  assigneeUserId?: string;
  startsAt?: string;
  endsAt?: string;
  title?: string;
  notes?: string;
  version?: string;
}

export interface ShiftValidationResult {
  valid: boolean;
  errors: ShiftValidationErrors;
  error?: string;
}

/**
 * Validates whether a value is a valid ISO 8601 date-time string.
 */
export function isValidIsoDateString(value: unknown): boolean {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  const timestamp = Date.parse(value);
  if (isNaN(timestamp)) return false;
  // Match standard ISO 8601 format (YYYY-MM-DDTHH:mm:ss...)
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/.test(value.trim());
}

/**
 * Validates shift title (optional, max 60 characters).
 */
export function validateShiftTitle(title?: string | null): ValidationResult {
  if (title === undefined || title === null || title.trim().length === 0) {
    return { valid: true };
  }
  if (title.trim().length > MAX_SHIFT_TITLE_LENGTH) {
    return { valid: false, error: `Title cannot exceed ${MAX_SHIFT_TITLE_LENGTH} characters` };
  }
  return { valid: true };
}

/**
 * Validates shift notes (optional, max 500 characters).
 */
export function validateShiftNotes(notes?: string | null): ValidationResult {
  if (notes === undefined || notes === null || notes.trim().length === 0) {
    return { valid: true };
  }
  if (notes.trim().length > MAX_SHIFT_NOTES_LENGTH) {
    return { valid: false, error: `Notes cannot exceed ${MAX_SHIFT_NOTES_LENGTH} characters` };
  }
  return { valid: true };
}

/**
 * Validates start and end timestamps:
 * 1. Both must be valid ISO 8601 date strings.
 * 2. End time must be strictly after start time (PRD FR-043).
 * 3. Duration cannot exceed 24 hours (PRD FR-043).
 * 4. When checkNotInPast is true, startsAt cannot be in the past (with 60s grace for clock skew).
 */
export function validateShiftTimes(
  startsAt: string,
  endsAt: string,
  options?: { checkNotInPast?: boolean; now?: number }
): { valid: boolean; error?: string; field?: 'startsAt' | 'endsAt' } {
  if (!isValidIsoDateString(startsAt)) {
    return { valid: false, error: 'Start time must be a valid ISO 8601 date string', field: 'startsAt' };
  }
  if (!isValidIsoDateString(endsAt)) {
    return { valid: false, error: 'End time must be a valid ISO 8601 date string', field: 'endsAt' };
  }

  const startTime = new Date(startsAt).getTime();
  const endTime = new Date(endsAt).getTime();

  if (endTime <= startTime) {
    return { valid: false, error: 'End time must be strictly after start time', field: 'endsAt' };
  }

  if (endTime - startTime > MAX_SHIFT_DURATION_MS) {
    return { valid: false, error: 'Shift duration cannot exceed 24 hours', field: 'endsAt' };
  }

  if (options?.checkNotInPast) {
    const referenceNow = options.now ?? Date.now();
    if (startTime < referenceNow - CLOCK_SKEW_GRACE_MS) {
      return { valid: false, error: 'Shift cannot start in the past', field: 'startsAt' };
    }
  }

  return { valid: true };
}

/**
 * Validates full input for creating a new shift (PRD Section 10.1).
 */
export function validateCreateShiftInput(
  input: {
    assigneeUserId?: string;
    startsAt?: string;
    endsAt?: string;
    title?: string | null;
    notes?: string | null;
  },
  options?: { checkNotInPast?: boolean; now?: number }
): ShiftValidationResult {
  const errors: ShiftValidationErrors = {};

  if (!input.assigneeUserId || input.assigneeUserId.trim().length === 0) {
    errors.assigneeUserId = 'Assignee is required';
  }

  if (!input.startsAt || input.startsAt.trim().length === 0) {
    errors.startsAt = 'Start time is required';
  }

  if (!input.endsAt || input.endsAt.trim().length === 0) {
    errors.endsAt = 'End time is required';
  }

  if (input.startsAt && input.endsAt) {
    const timesResult = validateShiftTimes(input.startsAt, input.endsAt, options);
    if (!timesResult.valid && timesResult.error) {
      if (timesResult.field === 'startsAt') {
        errors.startsAt = timesResult.error;
      } else {
        errors.endsAt = timesResult.error;
      }
    }
  }

  const titleResult = validateShiftTitle(input.title);
  if (!titleResult.valid && titleResult.error) {
    errors.title = titleResult.error;
  }

  const notesResult = validateShiftNotes(input.notes);
  if (!notesResult.valid && notesResult.error) {
    errors.notes = notesResult.error;
  }

  const firstError = Object.values(errors)[0];

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    ...(firstError ? { error: firstError } : {}),
  };
}

/**
 * Validates full input for updating an existing shift with optimistic locking (PRD FR-045).
 */
export function validateUpdateShiftInput(
  input: {
    version?: number;
    assigneeUserId?: string;
    startsAt?: string;
    endsAt?: string;
    title?: string | null;
    notes?: string | null;
  }
): ShiftValidationResult {
  const errors: ShiftValidationErrors = {};

  if (
    input.version === undefined ||
    input.version === null ||
    typeof input.version !== 'number' ||
    input.version < 1 ||
    !Number.isInteger(input.version)
  ) {
    errors.version = 'Version must be a positive integer';
  }

  if (input.assigneeUserId !== undefined && input.assigneeUserId.trim().length === 0) {
    errors.assigneeUserId = 'Assignee cannot be empty';
  }

  if (input.startsAt && input.endsAt) {
    const timesResult = validateShiftTimes(input.startsAt, input.endsAt);
    if (!timesResult.valid && timesResult.error) {
      if (timesResult.field === 'startsAt') {
        errors.startsAt = timesResult.error;
      } else {
        errors.endsAt = timesResult.error;
      }
    }
  } else if (input.startsAt && !isValidIsoDateString(input.startsAt)) {
    errors.startsAt = 'Start time must be a valid ISO 8601 date string';
  } else if (input.endsAt && !isValidIsoDateString(input.endsAt)) {
    errors.endsAt = 'End time must be a valid ISO 8601 date string';
  }

  const titleResult = validateShiftTitle(input.title);
  if (!titleResult.valid && titleResult.error) {
    errors.title = titleResult.error;
  }

  const notesResult = validateShiftNotes(input.notes);
  if (!notesResult.valid && notesResult.error) {
    errors.notes = notesResult.error;
  }

  const firstError = Object.values(errors)[0];

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    ...(firstError ? { error: firstError } : {}),
  };
}

