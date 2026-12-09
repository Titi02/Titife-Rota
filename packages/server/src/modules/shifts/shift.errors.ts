export class ShiftError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = 'ShiftError';
    this.code = code;
    this.status = status;
  }
}

export class ShiftNotFoundError extends ShiftError {
  constructor(message = 'Shift not found or has been deleted') {
    super('SHIFT_NOT_FOUND', 404, message);
    this.name = 'ShiftNotFoundError';
  }
}

export class ShiftOverlapError extends ShiftError {
  public readonly conflictingShiftId: string;

  constructor(
    conflictingShiftId: string,
    message = 'This team member already has a shift during this time. Overlapping shifts cannot be scheduled. Overrides are not supported.'
  ) {
    super('SHIFT_OVERLAP', 409, message);
    this.name = 'ShiftOverlapError';
    this.conflictingShiftId = conflictingShiftId;
  }
}

export class ShiftStaleVersionError extends ShiftError {
  constructor(message = 'Shift was modified by another manager. Please reload before editing.') {
    super('STALE_VERSION', 409, message);
    this.name = 'ShiftStaleVersionError';
  }
}

export class ShiftValidationError extends ShiftError {
  constructor(code: string, message: string, status = 422) {
    super(code, status, message);
    this.name = 'ShiftValidationError';
  }
}

export class ShiftWindowTooLargeError extends ShiftError {
  constructor(message = 'Calendar query window cannot exceed 42 days (PRD FR-049)') {
    super('WINDOW_TOO_LARGE', 400, message);
    this.name = 'ShiftWindowTooLargeError';
  }
}
