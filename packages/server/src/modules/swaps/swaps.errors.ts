export class SwapError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: unknown;

  constructor(code: string, message: string, status: number = 400, details?: unknown) {
    super(message);
    this.name = 'SwapError';
    this.code = code;
    this.status = status;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export class SwapOverlapError extends SwapError {
  public readonly conflictingShiftId?: string;

  constructor(
    conflictingShiftId?: string,
    message = 'Target colleague already has an overlapping shift in this team'
  ) {
    super(
      'SHIFT_OVERLAP',
      message,
      409,
      conflictingShiftId ? { conflictingShiftId } : undefined
    );
    this.name = 'SwapOverlapError';
    this.conflictingShiftId = conflictingShiftId;
  }
}

