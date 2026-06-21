/**
 * llm.ts — Unified streaming LLM dispatcher.
 *
 * Replaces the scattered callLLM/callLLMStreaming/callA/callO functions
 * in query.ts and queryStream.ts with a single async generator that yields
 * typed streaming events for all providers.
 *
 * Claude Code pattern: query.ts:181-199 defines LLM stream event types
 * that the query loop yields; here we produce the same event taxonomy.
 */
import type { ToolUseContent, TokenUsage } from '../types/message.js';
export interface LLMParams {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
    systemPrompt: string;
    messages: Array<{
        role: string;
        content: any;
    }>;
    tools: ProviderTool[];
    maxTokens: number;
    abortSignal: AbortSignal;
    /** Enable thinking/reasoning (Anthropic/DeepSeek extended thinking) */
    thinkingBudget?: number;
}
export interface ProviderTool {
    name: string;
    description: string;
    input_schema: Record<string, unknown>;
}
export type LLMStreamEvent = {
    type: 'message_start';
    usage: {
        input_tokens: number;
    } | null;
} | {
    type: 'content_block_start';
    index: number;
    content_block: LLMContentBlock;
} | {
    type: 'content_block_delta';
    index: number;
    delta: LLMDelta;
} | {
    type: 'content_block_stop';
    index: number;
} | {
    type: 'message_delta';
    delta: {
        stop_reason: string;
    };
    usage: {
        output_tokens: number;
    };
} | {
    type: 'message_stop';
} | {
    type: 'error';
    message: string;
};
export type LLMContentBlock = {
    type: 'text';
    text: string;
} | {
    type: 'thinking';
    thinking: string;
} | {
    type: 'redacted_thinking';
    data: string;
} | {
    type: 'tool_use';
    id: string;
    name: string;
    input: Record<string, unknown>;
};
export type LLMDelta = {
    type: 'text_delta';
    text: string;
} | {
    type: 'thinking_delta';
    thinking: string;
} | {
    type: 'input_json_delta';
    partial_json: string;
} | {
    type: 'signature_delta';
    signature: string;
};
export interface LLMResponse {
    text: string | null;
    thinking: string | null;
    thinkingElapsed: number;
    toolCalls: ToolUseContent[] | null;
    usage: TokenUsage;
    stopReason: string;
}
/**
 * Stream response from the LLM provider.
 * Every provider yields the unified LLMStreamEvent types.
 *
 * Usage:
 *   for await (const event of streamLLM(params)) {
 *     // dispatch to query loop state machine
 *   }
 */
export declare function streamLLM(params: LLMParams): AsyncGenerator<LLMStreamEvent>;
/**
 * Convenience: accumulate the streaming events into a single LLMResponse.
 * Used when the caller only cares about the final assembled result
 * (e.g., for side-question /btw, or headless SDK mode).
 */
export declare function streamLLMAccumulated(params: LLMParams): Promise<LLMResponse>;
//# sourceMappingURL=llm.d.ts.map