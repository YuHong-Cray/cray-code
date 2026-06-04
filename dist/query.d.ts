/**
 * query.ts — Core query loop for Cray Code (async generator pattern).
 *
 * Mirrors Claude Code's React pattern: `async function* query()` yields
 * typed QueryEvents that the React/Ink REPL consumes via for-await and
 * dispatches to React state updates.
 *
 * Supports Anthropic, OpenAI, Ollama, OpenRouter, DeepSeek, and custom providers.
 */
import type { ToolUseContext, ToolDef } from './Tool.js';
import type { ContentBlock } from './types/message.js';
import type { QueryEvent } from './types/events.js';
export interface QueryInput {
    prompt: string;
    /**
     * Full user content (text + image blocks, etc.).
     * When set, replaces `prompt` as the user's message content.
     */
    userContent?: string | ContentBlock[];
    context: ToolUseContext;
    systemPrompt?: string;
    model?: string;
    allowedTools?: string[];
    isSubAgent?: boolean;
    maxTurns?: number;
}
/**
 * Main query async generator — yields events as the agent loop runs.
 *
 * Usage:
 *   for await (const event of query({ prompt, context })) {
 *     // update React state per event type
 *   }
 */
export declare function query(input: QueryInput): AsyncGenerator<QueryEvent, void, unknown>;
export declare function buildSystemPrompt(context: ToolUseContext, customSystemPrompt?: string, isSubAgent?: boolean, toolPool?: ToolDef<any, any>[]): Promise<string>;
//# sourceMappingURL=query.d.ts.map