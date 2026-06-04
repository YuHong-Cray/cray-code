/**
 * Context Compaction Service for Cray Code.
 *
 * Mirrors Claude Code's compact/ directory.
 * When conversation grows too long, compact() summarizes old messages
 * and replaces them with a single compact block, keeping the last N
 * turns intact so the model can continue from where it left off.
 *
 * Strategies (mirrors Claude Code's compact/):
 *   autoCompact   — triggered automatically when estimated tokens > threshold
 *   snipCompact   — keeps only critical context, drops verbose tool outputs
 *   manualCompact — user runs /compact; most aggressive summarization
 */
import type { Message } from '../types/message.js';
export interface CompactOptions {
    /** How many recent turns to keep intact (default 3) */
    keepLastTurns?: number;
    /** Maximum character count for tool outputs to keep (default 2000) */
    maxToolOutputChars?: number;
    /** Custom summary to prepend (from user or auto-generated) */
    summary?: string;
}
export interface CompactResult {
    messages: Message[];
    removedCount: number;
    keptCount: number;
    summaryText: string;
    estimatedTokensSaved: number;
}
export declare function shouldAutoCompact(messages: Message[], tokenThreshold?: number): boolean;
/** Get estimated token count */
export declare function estimateTokens(messages: Message[]): number;
export declare function compact(messages: Message[], options?: CompactOptions): CompactResult;
//# sourceMappingURL=compact.d.ts.map