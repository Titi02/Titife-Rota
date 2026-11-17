/**
 * Rota Server — User Settings & Account Management Errors
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 10.4 & Section 13
 */

export class SettingsError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: unknown;

  constructor(code: string, message: string, status: number = 400, details?: unknown) {
    super(message);
    this.name = 'SettingsError';
    this.code = code;
    this.status = status;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

