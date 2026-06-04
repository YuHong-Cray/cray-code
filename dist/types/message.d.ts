/**
 * Core message types for the Cray Code agent system.
 */
export type Role = 'user' | 'assistant' | 'system';
export interface BaseMessage {
    role: Role;
    id: string;
    timestamp: number;
}
export interface TextContent {
    type: 'text';
    text: string;
}
export interface ToolUseContent {
    type: 'tool_use';
    id: string;
    name: string;
    input: Record<string, unknown>;
}
export interface ToolResultContent {
    type: 'tool_result';
    tool_use_id: string;
    content: string | Array<TextContent | ImageContent>;
    is_error?: boolean;
}
export interface ImageContent {
    type: 'image';
    source: {
        type: 'base64';
        media_type: string;
        data: string;
    };
}
export interface ThinkingContent {
    type: 'thinking';
    thinking: string;
    signature: string;
}
export interface RedactedThinkingContent {
    type: 'redacted_thinking';
    data: string;
}
export type ContentBlock = TextContent | ToolUseContent | ToolResultContent | ImageContent | ThinkingContent | RedactedThinkingContent;
export interface UserMessage extends BaseMessage {
    role: 'user';
    content: string | ContentBlock[];
}
export interface AssistantMessage extends BaseMessage {
    role: 'assistant';
    content: ContentBlock[];
    model: string;
    stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence';
    usage: TokenUsage;
}
export interface SystemMessage extends BaseMessage {
    role: 'system';
    content: string | ContentBlock[];
}
export type Message = UserMessage | AssistantMessage | SystemMessage;
export interface TokenUsage {
    inputTokens: number;
    outputTokens: number;
    cacheCreationInputTokens?: number;
    cacheReadInputTokens?: number;
}
export interface ConversationState {
    messages: Message[];
    summary?: string;
    tokenUsage: TokenUsage;
}
//# sourceMappingURL=message.d.ts.map