/**
 * retry.ts — Enhanced LLM API retry wrapper.
 *
 * Adopts Claude Code's withRetry.ts patterns:
 * - Exponential backoff with jitter (500ms base, 32s cap)
 * - Retry-After header respect
 * - Token overflow recovery (parse error, adjust max_tokens)
 * - Error classification (retryable vs fatal)
 * - Configurable max retries via CRAY_MAX_RETRIES env var
 * - Separate handling for 429 (rate limit), 529 (overloaded), 502/503 (transient)
 *
 * Claude Code reference: services/api/withRetry.ts
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface RetryContext {
  /** Adjusted max_tokens after token overflow recovery */
  adjustedMaxTokens?: number;
  /** Current attempt number (1-based) */
  attempt: number;
  /** Total max retries configured */
  maxRetries: number;
}

export interface RetryConfig {
  /** Max retries (default 10, or CRAY_MAX_RETRIES env) */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff (default 500) */
  baseDelayMs?: number;
  /** Max delay cap in ms (default 32000) */
  maxDelayMs?: number;
  /** AbortSignal for cancellation */
  signal?: AbortSignal;
  /** Called before each retry with error details */
  onRetry?: (error: Error, attempt: number, delayMs: number, ctx: RetryContext) => void;
}

export class RetryExhaustedError extends Error {
  constructor(
    public readonly originalError: Error,
    public readonly attempts: number,
  ) {
    super(`API call failed after ${attempts} retries: ${originalError.message}`);
    this.name = 'RetryExhaustedError';
    if (originalError.stack) {
      this.stack = originalError.stack;
    }
  }
}

// ─── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_MAX_RETRIES = 10;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 32_000;
const FLOOR_OUTPUT_TOKENS = 3000;

// ─── Error Classification ───────────────────────────────────────────────────

/** Extract HTTP status from an error (works with fetch errors and API errors) */
export function extractHttpStatus(error: unknown): number | null {
  if (error instanceof Response) return error.status;
  // Check for status in error message (common with fetch-based APIs)
  const msg = error instanceof Error ? error.message : String(error);
  const statusMatch = msg.match(/API (\d{3})/);
  if (statusMatch) return parseInt(statusMatch[1], 10);
  const statusMatch2 = msg.match(/status (\d{3})/i);
  if (statusMatch2) return parseInt(statusMatch2[1], 10);
  return null;
}

/** Extract Retry-After header value (seconds) from a Response or error */
export function extractRetryAfter(error: unknown): number | null {
  if (error instanceof Response) {
    const header = error.headers.get('retry-after');
    if (header) {
      const seconds = parseInt(header, 10);
      if (!isNaN(seconds)) return seconds;
    }
  }
  return null;
}

/** Check if error is a 529 Overloaded */
export function is529Error(error: unknown): boolean {
  const status = extractHttpStatus(error);
  if (status === 529) return true;
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes('overloaded_error') || msg.includes('529');
}

/** Check if error is a rate limit (429) */
export function is429Error(error: unknown): boolean {
  return extractHttpStatus(error) === 429;
}

/** Check if error is a transient server error that should be retried */
export function isTransientError(error: unknown): boolean {
  const status = extractHttpStatus(error);
  if (status === 429 || status === 503 || status === 502 || status === 504) return true;
  if (is529Error(error)) return true;
  // Connection errors (ECONNRESET, EPIPE, etc.)
  if (error instanceof TypeError && error.message.includes('fetch')) return true;
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('ECONNRESET') || msg.includes('EPIPE') || msg.includes('ETIMEDOUT')) return true;
  return false;
}

/** Check if error is retryable (broader than transient — includes auth, timeouts) */
export function isRetryableError(error: unknown): boolean {
  if (isTransientError(error)) return true;

  const status = extractHttpStatus(error);
  // Request timeout
  if (status === 408) return true;
  // Lock timeout / conflict
  if (status === 409) return true;
  // Auth errors (may be token expiry — retry after refresh)
  if (status === 401) return true;
  // Any 5xx server error
  if (status && status >= 500 && status < 600) return true;
  // Connection errors
  if (error instanceof TypeError && error.message.includes('fetch')) return true;

  return false;
}

// ─── Token Overflow Recovery ───────────────────────────────────────────────

export interface TokenOverflowData {
  inputTokens: number;
  maxTokens: number;
  contextLimit: number;
}

/**
 * Parse context overflow / token limit errors from various providers.
 * Claude Code pattern: parseMaxTokensContextOverflowError() in withRetry.ts
 *
 * Supports:
 * - Anthropic:   "input length and max_tokens exceed context limit: 188059 + 20000 > 200000"
 * - DeepSeek:    "maximum context length is 65536 tokens. However, your messages resulted in 80000 tokens"
 * - OpenAI:      "This model's maximum context length is 128000 tokens. However, you requested 150000 tokens"
 * - Generic:     "reduce the length of the messages", "context length exceeded"
 */
export function parseTokenOverflowError(error: unknown): TokenOverflowData | null {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();

  // ── Pattern 1: Anthropic format ─────────────────────────────────────
  // "input length and `max_tokens` exceed context limit: X + Y > Z"
  const anthropicRegex = /input length and (?:`max_tokens`|max_tokens) exceed context limit:\s*(\d+)\s*\+\s*(\d+)\s*>\s*(\d+)/;
  const aMatch = msg.match(anthropicRegex);
  if (aMatch && aMatch.length === 4) {
    const inputTokens = parseInt(aMatch[1]!, 10);
    const maxTokens = parseInt(aMatch[2]!, 10);
    const contextLimit = parseInt(aMatch[3]!, 10);
    if (!isNaN(inputTokens) && !isNaN(maxTokens) && !isNaN(contextLimit)) {
      return { inputTokens, maxTokens, contextLimit };
    }
  }

  // ── Pattern 2: DeepSeek / OpenAI format ─────────────────────────────
  // "maximum context length is N tokens. However, your messages resulted in M tokens"
  // "However, you requested M tokens"
  const maxContextRegex = /(?:maximum\s+)?context\s+(?:length|window)(?:\s+is\s+|\s+of\s+)(\d[\d,]*)\s*(?:tokens?)?.*?(?:resulted\sin\s|you\s+requested\s|exceed|exceeds)(\d[\d,]*)/is;
  const cMatch = msg.match(maxContextRegex);
  if (cMatch && cMatch.length === 3) {
    const contextLimit = parseInt(cMatch[1]!.replace(/,/g, ''), 10);
    const totalTokens = parseInt(cMatch[2]!.replace(/,/g, ''), 10);
    if (!isNaN(contextLimit) && !isNaN(totalTokens)) {
      // Estimate input tokens as total - a conservative max_tokens guess
      const estimatedInput = Math.round(totalTokens * 0.9);
      const estimatedMax = totalTokens - estimatedInput;
      return {
        inputTokens: estimatedInput,
        maxTokens: Math.max(estimatedMax, 4096),
        contextLimit,
      };
    }
  }

  // ── Pattern 3: Generic "reduce length" hints ────────────────────────
  // These indicate context pressure even if we can't parse exact numbers.
  // We return a conservative estimate that still allows recovery.
  if (
    (lower.includes('context') && lower.includes('exceed')) ||
    (lower.includes('reduce') && lower.includes('length')) ||
    (lower.includes('too') && lower.includes('token')) ||
    (lower.includes('max') && lower.includes('token') && lower.includes('exceed')) ||
    (lower.includes('400') && lower.includes('context'))
  ) {
    // Conservative: assume 100K input with 8K output against a 128K limit
    // The actual adjustment will scale down to available context
    return {
      inputTokens: 100000,
      maxTokens: 8192,
      contextLimit: 128000,
    };
  }

  return null;
}

/**
 * Calculate adjusted max_tokens that will fit within the remaining context.
 * Claude Code pattern: max_tokens adjustment in withRetry.ts
 */
export function calculateAdjustedMaxTokens(
  overflow: TokenOverflowData,
  minOutputTokens = FLOOR_OUTPUT_TOKENS,
): number | null {
  const safetyBuffer = 1000;
  const availableContext = Math.max(0, overflow.contextLimit - overflow.inputTokens - safetyBuffer);

  if (availableContext < minOutputTokens) {
    return null; // Can't even fit minimum output tokens
  }

  return Math.max(minOutputTokens, availableContext);
}

// ─── Backoff Calculation ────────────────────────────────────────────────────

/**
 * Calculate retry delay with exponential backoff and jitter.
 * Claude Code pattern: getRetryDelay() in withRetry.ts
 *
 * Formula: min(baseDelay * 2^(attempt-1), maxDelay) + random(0, 0.25 * delay)
 * Respects Retry-After header if present.
 */
export function getRetryDelay(
  attempt: number,
  retryAfterSeconds?: number | null,
  baseDelayMs = BASE_DELAY_MS,
  maxDelayMs = MAX_DELAY_MS,
): number {
  // If server provides Retry-After, use that directly
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    return retryAfterSeconds * 1000;
  }

  const base = Math.min(baseDelayMs * Math.pow(2, attempt - 1), maxDelayMs);
  const jitter = Math.random() * 0.25 * base;
  return Math.floor(base + jitter);
}

// ─── Main Retry Wrapper ─────────────────────────────────────────────────────

/**
 * Execute an async operation with retry logic.
 *
 * The operation receives (attempt, context) where context.attempt is the
 * current attempt number (1-based) and context.adjustedMaxTokens may be
 * set if a previous attempt hit a token overflow error.
 *
 * Returns the operation's result on success.
 * Throws RetryExhaustedError if all retries are exhausted.
 * Throws the original error if it's not retryable.
 *
 * Usage:
 *   const result = await withRetry(
 *     async (attempt, ctx) => {
 *       const maxTokens = ctx.adjustedMaxTokens ?? defaultMaxTokens;
 *       return await callLLM({ ...params, maxTokens });
 *     },
 *     { maxRetries: 10, signal: abortSignal }
 *   );
 */
export async function withRetry<T>(
  operation: (attempt: number, ctx: RetryContext) => Promise<T>,
  config: RetryConfig = {},
): Promise<T> {
  const maxRetries = config.maxRetries ??
    (process.env.CRAY_MAX_RETRIES ? parseInt(process.env.CRAY_MAX_RETRIES, 10) : DEFAULT_MAX_RETRIES);
  const baseDelayMs = config.baseDelayMs ?? BASE_DELAY_MS;
  const maxDelayMs = config.maxDelayMs ?? MAX_DELAY_MS;

  const ctx: RetryContext = { attempt: 0, maxRetries };
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    // Check abort signal
    if (config.signal?.aborted) {
      throw new Error('Aborted');
    }

    ctx.attempt = attempt;

    try {
      return await operation(attempt, ctx);
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      lastError = err;

      // Don't retry if aborted
      if (err.name === 'AbortError' || err.message === 'Aborted') {
        throw err;
      }

      // Check if error is retryable
      if (!isRetryableError(err) && !parseTokenOverflowError(err)) {
        // Not retryable — throw immediately
        // But check for token overflow first (can happen on any status)
        throw err;
      }

      // Token overflow recovery: adjust max_tokens and retry
      const overflow = parseTokenOverflowError(err);
      if (overflow) {
        const adjusted = calculateAdjustedMaxTokens(overflow);
        if (adjusted !== null) {
          ctx.adjustedMaxTokens = adjusted;
          config.onRetry?.(err, attempt, 0, ctx);
          continue; // Retry immediately with adjusted tokens
        }
        // Can't adjust — context is truly exhausted
        throw err;
      }

      // Stop retrying if we've exhausted attempts
      if (attempt > maxRetries) {
        throw new RetryExhaustedError(err, attempt - 1);
      }

      // Calculate delay
      const retryAfter = extractRetryAfter(err);
      const delayMs = getRetryDelay(attempt, retryAfter, baseDelayMs, maxDelayMs);

      config.onRetry?.(err, attempt, delayMs, ctx);

      // Wait with abort support
      await sleep(delayMs, config.signal);
    }
  }

  throw new RetryExhaustedError(
    lastError ?? new Error('Unknown error'),
    maxRetries,
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
