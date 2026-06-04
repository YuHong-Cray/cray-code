/**
 * forkedAgent.ts — Forked agent execution with limited tool support.
 *
 * Creates a lightweight agent call that shares the main conversation's
 * prompt context for cache reuse. Used by /btw side questions.
 * Supports web_search and web_fetch tools for information lookup.
 */
import type { ToolUseContext } from '../Tool.js';
import type { Message, TokenUsage } from '../types/message.js';
export interface CacheSafeParams {
    systemPrompt: string;
    userContext: string;
    systemContext: string;
    toolUseContext: ToolUseContext;
    forkContextMessages: Message[];
}
export declare function getLastCacheSafeParams(): CacheSafeParams | null;
export declare function setLastCacheSafeParams(params: CacheSafeParams): void;
export interface ForkedAgentInput {
    promptMessages: Message[];
    cacheSafeParams: CacheSafeParams;
    canUseTool?: (toolName: string) => Promise<{
        behavior: 'allow' | 'deny';
        message?: string;
    }>;
    querySource?: string;
    forkLabel?: string;
    maxTurns?: number;
    skipCacheWrite?: boolean;
}
export interface ForkedAgentResult {
    messages: Message[];
    totalUsage: TokenUsage;
}
/**
 * Run a forked agent — lightweight agent call with limited web tools.
 * Shares the main conversation context for prompt cache reuse.
 */
export declare function runForkedAgent(input: ForkedAgentInput): Promise<ForkedAgentResult>;
//# sourceMappingURL=forkedAgent.d.ts.map