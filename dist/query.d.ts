/**
 * query.ts — Unified streaming query engine for Cray Code.
 *
 * The single query() async generator replaces both the old non-streaming
 * query.ts and the streaming queryStream.ts. Every API call uses streaming;
 * the generator yields fine-grained QueryEvents that the REPL consumes
 * via for-await and dispatches through handleMessageFromStream().
 *
 * Claude Code pattern: query.ts is the core turn loop that calls the API,
 * executes tools, and yields events.
 */
import type { ToolUseContext } from './Tool.js';
import type { ContentBlock } from './types/message.js';
import type { QueryEvent } from './types/events.js';
export interface QueryInput {
    prompt: string;
    /** Full user content (text + image blocks, etc.). Overrides prompt. */
    userContent?: string | ContentBlock[];
    context: ToolUseContext;
    systemPrompt?: string;
    model?: string;
    allowedTools?: string[];
    isSubAgent?: boolean;
    maxTurns?: number;
    /** When true, uses accumulated (non-generator) streaming for simpler callers */
    accumulated?: boolean;
}
export declare function setPermissionResolver(fn: (toolName: string, message: string) => Promise<'allow' | 'deny' | 'allowAll'>): void;
/**
 * Core query async generator — yields events as the agent loop runs.
 *
 * Usage:
 *   for await (const event of query({ prompt, context })) {
 *     handleMessageFromStream(event, callbacks);
 *   }
 */
export declare function query(input: QueryInput): AsyncGenerator<QueryEvent, void, unknown>;
export declare function historyToConversation(history: Array<{
    role: string;
    content: any;
    id?: string;
    timestamp?: number;
    model?: string;
}>, newPrompt: string | ContentBlock[]): Array<{
    role: string;
    content: any;
}>;
//# sourceMappingURL=query.d.ts.map