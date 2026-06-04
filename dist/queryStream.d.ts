/**
 * queryStream.ts — Streaming query engine with long-task support.
 *
 * Architecture inspired by Claude Code's query loop:
 * - Auto-compaction before API calls when conversation is too large
 * - Tool result budget management to cap oversized results
 * - Retry on transient API errors (429, 503)
 * - Unlimited turns for long tasks (beyond maxTurns if model keeps tool-calling)
 *
 * Usage:
 *   for await (const event of queryStream(input, callbacks)) {
 *     // update React state per event type
 *   }
 */
import type { ToolUseContext } from './Tool.js';
import type { ContentBlock } from './types/message.js';
import type { QueryEvent } from './types/events.js';
export interface StreamCallbacks {
    onThinking: (text: string, turn: number) => void;
    onText: (text: string, turn: number) => void;
}
export interface QueryStreamInput {
    /**
     * User text prompt. Ignored if `userContent` is set.
     * historyToConversation appends this as a user message.
     */
    prompt: string;
    /**
     * Full user content (text + image blocks, etc.).
     * When set, this replaces `prompt` as the user's message content.
     * The message is still appended by historyToConversation.
     */
    userContent?: string | ContentBlock[];
    context: ToolUseContext;
    systemPrompt?: string;
    model?: string;
    allowedTools?: string[];
    isSubAgent?: boolean;
    maxTurns?: number;
}
export declare function queryStream(input: QueryStreamInput, cb: StreamCallbacks): AsyncGenerator<QueryEvent, void, unknown>;
export declare function setPermissionResolver(fn: (toolName: string, message: string) => Promise<'allow' | 'deny' | 'allowAll'>): void;
//# sourceMappingURL=queryStream.d.ts.map