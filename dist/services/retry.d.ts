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
export declare class RetryExhaustedError extends Error {
    readonly originalError: Error;
    readonly attempts: number;
    constructor(originalError: Error, attempts: number);
}
/** Extract HTTP status from an error (works with fetch errors and API errors) */
export declare function extractHttpStatus(error: unknown): number | null;
/** Extract Retry-After header value (seconds) from a Response or error */
export declare function extractRetryAfter(error: unknown): number | null;
/** Check if error is a 529 Overloaded */
export declare function is529Error(error: unknown): boolean;
/** Check if error is a rate limit (429) */
export declare function is429Error(error: unknown): boolean;
/** Check if error is a transient server error that should be retried */
export declare function isTransientError(error: unknown): boolean;
/** Check if error is retryable (broader than transient — includes auth, timeouts) */
export declare function isRetryableError(error: unknown): boolean;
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
export declare function parseTokenOverflowError(error: unknown): TokenOverflowData | null;
/**
 * Calculate adjusted max_tokens that will fit within the remaining context.
 * Claude Code pattern: max_tokens adjustment in withRetry.ts
 */
export declare function calculateAdjustedMaxTokens(overflow: TokenOverflowData, minOutputTokens?: number): number | null;
/**
 * Calculate retry delay with exponential backoff and jitter.
 * Claude Code pattern: getRetryDelay() in withRetry.ts
 *
 * Formula: min(baseDelay * 2^(attempt-1), maxDelay) + random(0, 0.25 * delay)
 * Respects Retry-After header if present.
 */
export declare function getRetryDelay(attempt: number, retryAfterSeconds?: number | null, baseDelayMs?: number, maxDelayMs?: number): number;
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
export declare function withRetry<T>(operation: (attempt: number, ctx: RetryContext) => Promise<T>, config?: RetryConfig): Promise<T>;
//# sourceMappingURL=retry.d.ts.map