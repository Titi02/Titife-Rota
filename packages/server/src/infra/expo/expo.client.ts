/**
 * Expo Push HTTP Client (Phase 2.2 / Stage 2.2A)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (Push notifications, FR-111..FR-127), Section 6.4 (Send decision)
 * - PRD Section 7.2 & 7.3: Expo push service integration via HTTP/2 API
 * - PRD FR-121: Immediate identification of DeviceNotRegistered errors
 * - Zero unapproved external dependencies: Uses Node.js built-in `fetch`
 *
 * Invariants:
 * 1. An accepted Expo ticket (status: 'ok') DOES NOT prove delivery to the device.
 *    It only acknowledges receipt by the Expo push relay server.
 * 2. Message batching adheres strictly to Expo's limit of at most 100 messages per chunk.
 * 3. Never logs push tokens, auth credentials, or sensitive notification data in error/debug logs.
 * 4. Distinguishes transient errors (429, 5xx, network timeouts, MessageRateExceeded) from permanent errors (DeviceNotRegistered, MessageTooBig).
 * 5. Injectable fetch transport, API URL, and timeout for 100% isolated unit testing.
 */

export interface ExpoPushMessage {
  to: string | string[];
  data?: Record<string, unknown>;
  title?: string;
  body?: string;
  sound?: 'default' | null;
  ttl?: number;
  expiration?: number;
  priority?: 'default' | 'normal' | 'high';
  badge?: number;
  channelId?: string;
  categoryId?: string;
  mutableContent?: boolean;
}

export type ExpoTicketStatus = 'ok' | 'error';

export interface ExpoTicketErrorDetails {
  error?:
    | 'DeviceNotRegistered'
    | 'MessageTooBig'
    | 'MessageRateExceeded'
    | 'InvalidCredentials'
    | string;
  [key: string]: unknown;
}

export interface ExpoPushTicket {
  status: ExpoTicketStatus;
  id?: string;
  message?: string;
  details?: ExpoTicketErrorDetails;
}

export interface ExpoPushResponse {
  data?: ExpoPushTicket[];
  errors?: Array<{
    code: string;
    message: string;
    [key: string]: unknown;
  }>;
}

export interface ExpoTicketResult {
  recipientToken: string;
  status: ExpoTicketStatus;
  ticketId?: string;
  message?: string;
  details?: ExpoTicketErrorDetails;
  isDeviceNotRegistered: boolean;
  isTransient: boolean;
}

export interface ExpoSendBatchResult {
  totalMessages: number;
  successfulTickets: string[];
  deviceNotRegisteredTokens: string[];
  ticketResults: ExpoTicketResult[];
  hasTransientFailures: boolean;
  transientErrors: string[];
  permanentErrors: string[];
}

export interface ExpoReceipt {
  status: 'ok' | 'error';
  message?: string;
  details?: ExpoTicketErrorDetails;
}

export type ExpoReceiptMap = Record<string, ExpoReceipt>;

export interface ExpoGetReceiptsResponse {
  data?: ExpoReceiptMap;
  errors?: Array<{
    code: string;
    message: string;
    [key: string]: unknown;
  }>;
}

export interface ExpoReceiptBatchResult {
  receipts: ExpoReceiptMap;
  hasTransientFailures: boolean;
  transientErrors: string[];
  permanentErrors: string[];
}

export interface ExpoPushClientDependencies {
  apiUrl?: string;
  accessToken?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class ExpoPushClient {
  public static readonly CHUNK_LIMIT = 100;
  public static readonly DEFAULT_API_URL = 'https://exp.host/--/api/v2/push/send';
  public static readonly DEFAULT_RECEIPTS_API_URL = 'https://exp.host/--/api/v2/push/getReceipts';
  public static readonly RECEIPTS_CHUNK_LIMIT = 1000;
  public static readonly DEFAULT_TIMEOUT_MS = 10000;

  private readonly apiUrl: string;
  private readonly accessToken?: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(deps?: ExpoPushClientDependencies) {
    this.apiUrl = deps?.apiUrl ?? process.env.EXPO_PUSH_API_URL ?? ExpoPushClient.DEFAULT_API_URL;
    this.accessToken = deps?.accessToken ?? process.env.EXPO_ACCESS_TOKEN;
    this.defaultTimeoutMs = deps?.timeoutMs ?? ExpoPushClient.DEFAULT_TIMEOUT_MS;
    this.fetchFn = deps?.fetchFn ?? globalThis.fetch;
  }

  /**
   * Validates whether a string matches standard Expo push token formats:
   * - ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]
   * - ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]
   * - Generic 32+ character alphanumeric/hyphen base64 string
   */
  public static isExpoPushToken(token: unknown): boolean {
    if (typeof token !== 'string') return false;
    const trimmed = token.trim();
    if (trimmed.length < 10 || trimmed.length > 256) return false;
    return (
      trimmed.startsWith('ExponentPushToken[') ||
      trimmed.startsWith('ExpoPushToken[') ||
      /^[a-zA-Z0-9_-]{32,}$/.test(trimmed)
    );
  }

  /**
   * Splits an array of push messages into chunks of at most 100 messages (Expo limit).
   */
  public chunkMessages(messages: ExpoPushMessage[]): ExpoPushMessage[][] {
    const chunks: ExpoPushMessage[][] = [];
    for (let i = 0; i < messages.length; i += ExpoPushClient.CHUNK_LIMIT) {
      chunks.push(messages.slice(i, i + ExpoPushClient.CHUNK_LIMIT));
    }
    return chunks;
  }

  /**
   * Flattens and normalizes messages so each recipient token has an explicit tracking reference.
   * If a message specifies an array of `to` tokens, splits it into individual message records.
   */
  public normalizeMessages(messages: ExpoPushMessage[]): Array<{ token: string; message: ExpoPushMessage }> {
    const normalized: Array<{ token: string; message: ExpoPushMessage }> = [];

    for (const msg of messages) {
      const recipients = Array.isArray(msg.to) ? msg.to : [msg.to];
      for (const recipient of recipients) {
        if (typeof recipient === 'string' && recipient.trim().length > 0) {
          normalized.push({
            token: recipient.trim(),
            message: { ...msg, to: recipient.trim() },
          });
        }
      }
    }

    return normalized;
  }

  /**
   * Sends a batch of push messages through the Expo Push HTTP/2 API.
   *
   * Error Handling & Resilience:
   * 1. Automatic chunking: chunks messages into batches <= 100.
   * 2. Bounded timeout: uses AbortController to guarantee requests never hang indefinitely.
   * 3. Transient classification: marks HTTP 429, 5xx, timeouts, network errors, and MessageRateExceeded as transient.
   * 4. Permanent classification: marks DeviceNotRegistered and MessageTooBig as permanent.
   * 5. Sanitized logging: never logs sensitive payload details or tokens in console errors.
   */
  public async sendPushNotifications(
    messages: ExpoPushMessage[],
    options?: { timeoutMs?: number }
  ): Promise<ExpoSendBatchResult> {
    const normalized = this.normalizeMessages(messages);
    const result: ExpoSendBatchResult = {
      totalMessages: normalized.length,
      successfulTickets: [],
      deviceNotRegisteredTokens: [],
      ticketResults: [],
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    };

    if (normalized.length === 0) {
      return result;
    }

    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const rawMessages = normalized.map((n) => n.message);
    const chunks = this.chunkMessages(rawMessages);

    let tokenIndex = 0;

    for (const chunk of chunks) {
      const chunkTokens = normalized.slice(tokenIndex, tokenIndex + chunk.length).map((n) => n.token);
      tokenIndex += chunk.length;

      try {
        const chunkResponse = await this.sendSingleChunk(chunk, timeoutMs);
        this.processChunkResponse(chunkResponse, chunkTokens, result);
      } catch (err: unknown) {
        // Entire chunk failed due to network / HTTP error
        const isTransient = this.isTransientError(err);
        const errMsg = err instanceof Error ? err.message : String(err);

        if (isTransient) {
          result.hasTransientFailures = true;
          result.transientErrors.push(`Chunk delivery failed (transient): ${errMsg}`);
        } else {
          result.permanentErrors.push(`Chunk delivery failed (permanent): ${errMsg}`);
        }

        // Record failed tickets for all tokens in this chunk
        for (const token of chunkTokens) {
          result.ticketResults.push({
            recipientToken: token,
            status: 'error',
            message: errMsg,
            isDeviceNotRegistered: false,
            isTransient,
          });
        }
      }
    }

    return result;
  }

  /**
   * Sends a single chunk of <= 100 messages to Expo Push API.
   */
  private async sendSingleChunk(messages: ExpoPushMessage[], timeoutMs: number): Promise<ExpoPushResponse> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Expo push request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
    };

    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }

    try {
      const fetchPromise = this.fetchFn(this.apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(messages),
        signal: controller.signal,
      });

      const response = await Promise.race([fetchPromise, timeoutPromise]);

      if (!response.ok) {
        const status = response.status;
        let responseBody: string | null = null;
        try {
          responseBody = await response.text();
        } catch {
          // ignore text read failure
        }

        if (status === 429) {
          const err = new Error(`Expo Push API rate limited (HTTP 429)`);
          (err as any).status = 429;
          (err as any).isTransient = true;
          throw err;
        }

        if (status >= 500) {
          const err = new Error(`Expo Push API service error (HTTP ${status})`);
          (err as any).status = status;
          (err as any).isTransient = true;
          throw err;
        }

        const err = new Error(
          `Expo Push API rejected request with HTTP ${status}${responseBody ? `: ${responseBody.slice(0, 200)}` : ''}`
        );
        (err as any).status = status;
        (err as any).isTransient = false;
        throw err;
      }

      const json = (await response.json()) as ExpoPushResponse;
      return json;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Evaluates tickets returned in an Expo response chunk against the tokens sent.
   */
  private processChunkResponse(
    response: ExpoPushResponse,
    tokens: string[],
    aggregateResult: ExpoSendBatchResult
  ): void {
    // Check top-level API errors
    if (response.errors && response.errors.length > 0) {
      const topErrorMsg = response.errors.map((e) => e.message).join('; ');
      aggregateResult.hasTransientFailures = true;
      aggregateResult.transientErrors.push(`Expo top-level error: ${topErrorMsg}`);

      for (const token of tokens) {
        aggregateResult.ticketResults.push({
          recipientToken: token,
          status: 'error',
          message: topErrorMsg,
          isDeviceNotRegistered: false,
          isTransient: true,
        });
      }
      return;
    }

    const tickets = response.data ?? [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const ticket: ExpoPushTicket | undefined = tickets[i];

      if (!ticket) {
        // Missing ticket in response array
        aggregateResult.ticketResults.push({
          recipientToken: token,
          status: 'error',
          message: 'Malformed Expo response: missing ticket at index',
          isDeviceNotRegistered: false,
          isTransient: true,
        });
        aggregateResult.hasTransientFailures = true;
        continue;
      }

      if (ticket.status === 'ok') {
        const ticketId = ticket.id ?? 'UNKNOWN_TICKET_ID';
        aggregateResult.successfulTickets.push(ticketId);
        aggregateResult.ticketResults.push({
          recipientToken: token,
          status: 'ok',
          ticketId,
          isDeviceNotRegistered: false,
          isTransient: false,
        });
      } else {
        const errorCode = ticket.details?.error;
        const isDeviceNotReg = errorCode === 'DeviceNotRegistered';
        const isTransient = errorCode === 'MessageRateExceeded';

        if (isDeviceNotReg) {
          aggregateResult.deviceNotRegisteredTokens.push(token);
          aggregateResult.permanentErrors.push(`DeviceNotRegistered for recipient token`);
        } else if (isTransient) {
          aggregateResult.hasTransientFailures = true;
          aggregateResult.transientErrors.push(`MessageRateExceeded for recipient token`);
        } else {
          aggregateResult.permanentErrors.push(`Ticket error: ${ticket.message ?? errorCode ?? 'unknown error'}`);
        }

        aggregateResult.ticketResults.push({
          recipientToken: token,
          status: 'error',
          message: ticket.message,
          details: ticket.details,
          isDeviceNotRegistered: isDeviceNotReg,
          isTransient,
        });
      }
    }
  }

  /**
   * Helper to classify exceptions as transient (retryable via BullMQ) or permanent.
   */
  public isTransientError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;

    // Explicit transient flag
    if ('isTransient' in err && (err as any).isTransient === true) {
      return true;
    }

    // HTTP status checks
    if ('status' in err) {
      const status = (err as any).status;
      if (status === 429 || (status >= 500 && status <= 599)) {
        return true;
      }
    }

    // Message-based heuristics for network and connection failures
    const msg = (err as Error).message ?? '';
    const code = (err as any).code ?? '';

    return (
      msg.includes('timed out') ||
      msg.includes('ECONNREFUSED') ||
      msg.includes('ECONNRESET') ||
      msg.includes('ETIMEDOUT') ||
      msg.includes('EAI_AGAIN') ||
      msg.includes('network') ||
      code === 'UND_ERR_CONNECT_TIMEOUT' ||
      code === 'UND_ERR_SOCKET'
    );
  }

  /**
   * Retrieves push notification delivery receipts from the Expo HTTP API.
   *
   * Invariants:
   * 1. Batches up to 1,000 ticket IDs per chunk per Expo specification.
   * 2. Bounded timeout via AbortController.
   * 3. Never logs raw push tokens or credentials.
   * 4. Categorizes network/HTTP 5xx failures as transient.
   */
  public async getPushNotificationReceipts(
    ticketIds: string[],
    options?: { timeoutMs?: number }
  ): Promise<ExpoReceiptBatchResult> {
    const result: ExpoReceiptBatchResult = {
      receipts: {},
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    };

    if (!ticketIds || ticketIds.length === 0) {
      return result;
    }

    const uniqueIds = Array.from(
      new Set(ticketIds.filter((id) => typeof id === 'string' && id.trim().length > 0))
    );
    if (uniqueIds.length === 0) {
      return result;
    }

    const chunks: string[][] = [];
    for (let i = 0; i < uniqueIds.length; i += ExpoPushClient.RECEIPTS_CHUNK_LIMIT) {
      chunks.push(uniqueIds.slice(i, i + ExpoPushClient.RECEIPTS_CHUNK_LIMIT));
    }

    const receiptsApiUrl =
      process.env.EXPO_PUSH_RECEIPTS_API_URL ?? ExpoPushClient.DEFAULT_RECEIPTS_API_URL;
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;

    for (const chunk of chunks) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          'Accept': 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        };

        if (this.accessToken) {
          headers['Authorization'] = `Bearer ${this.accessToken}`;
        }

        const res = await this.fetchFn(receiptsApiUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ ids: chunk }),
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (!res.ok) {
          const isTransient = res.status === 429 || (res.status >= 500 && res.status <= 599);
          const errMsg = `HTTP ${res.status}: Failed to fetch receipts`;
          if (isTransient) {
            result.hasTransientFailures = true;
            result.transientErrors.push(errMsg);
          } else {
            result.permanentErrors.push(errMsg);
          }
          continue;
        }

        const data = (await res.json()) as ExpoGetReceiptsResponse;
        if (data.data && typeof data.data === 'object') {
          Object.assign(result.receipts, data.data);
        }

        if (Array.isArray(data.errors) && data.errors.length > 0) {
          for (const err of data.errors) {
            result.hasTransientFailures = true;
            result.transientErrors.push(err.message || String(err.code));
          }
        }
      } catch (err: unknown) {
        clearTimeout(timer);
        const isTransient = this.isTransientError(err);
        const errMsg = err instanceof Error ? err.message : String(err);
        if (isTransient) {
          result.hasTransientFailures = true;
          result.transientErrors.push(errMsg);
        } else {
          result.permanentErrors.push(errMsg);
        }
      }
    }

    return result;
  }
}
