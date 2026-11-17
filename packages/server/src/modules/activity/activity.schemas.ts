import { z } from 'zod';

export interface CursorPayload {
  v: 1;
  t: string; // ISO-8601 string with millisecond precision
  id: string;
}

export class InvalidCursorError extends Error {
  constructor(message = 'Malformed or invalid cursor') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

/**
 * Encodes cursor payload into an opaque base64url string.
 * PRD FR-057: The cursor is an opaque base64url string of {v, t, id}.
 */
export function encodeCursor(payload: CursorPayload): string {
  const json = JSON.stringify({
    v: 1,
    t: payload.t,
    id: payload.id,
  });
  return Buffer.from(json, 'utf-8').toString('base64url');
}

/**
 * Decodes and validates an opaque base64url cursor string.
 * Rejects malformed JSON, wrong versions, invalid dates, and empty IDs.
 */
export function decodeCursor(cursorStr: string): CursorPayload {
  if (typeof cursorStr !== 'string' || !cursorStr.trim()) {
    throw new InvalidCursorError('Malformed or invalid cursor: cursor cannot be empty');
  }

  try {
    const json = Buffer.from(cursorStr.trim(), 'base64url').toString('utf-8');
    const parsed = JSON.parse(json);

    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Cursor must be a JSON object');
    }

    if (parsed.v !== 1) {
      throw new Error(`Unsupported cursor version: ${parsed.v}`);
    }

    if (typeof parsed.t !== 'string' || Number.isNaN(new Date(parsed.t).getTime())) {
      throw new Error('Cursor timestamp must be a valid ISO-8601 date');
    }

    if (typeof parsed.id !== 'string' || !parsed.id.trim()) {
      throw new Error('Cursor record id must be a non-empty string');
    }

    return {
      v: 1,
      t: parsed.t,
      id: parsed.id.trim(),
    };
  } catch {
    throw new InvalidCursorError('Malformed or invalid cursor');
  }
}

/**
 * Zod validation for GET /v1/teams/:teamId/activity query params.
 * PRD FR-059: Page size defaults to 20 and has a maximum of 50.
 */
export const activityQuerySchema = z.object({
  limit: z
    .string()
    .optional()
    .transform((val) => (val !== undefined ? parseInt(val, 10) : 20))
    .refine((num) => !isNaN(num) && num >= 1 && num <= 50, {
      message: 'Limit must be an integer between 1 and 50',
    }),
  cursor: z.string().optional(),
});

export type ActivityQueryInput = z.infer<typeof activityQuerySchema>;

export interface ActivityActor {
  userId: string;
  name: string;
}

export interface ActivityItem {
  id: string;
  teamId: string;
  type: string;
  actor: ActivityActor;
  shiftId: string | null;
  swapRequestId: string | null;
  swapId?: string | null;
  summary: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityFeedResponse {
  items: ActivityItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

