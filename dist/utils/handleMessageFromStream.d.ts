/**
 * handleMessageFromStream.ts — Event-to-state mapper.
 *
 * Maps every QueryEvent from the query() async generator to React state
 * updates via callbacks. This is the bridge between the query engine's
 * imperative event loop and React's declarative component tree.
 *
 * Claude Code pattern: utils/messages.ts:2930
 */
import type { QueryEvent } from '../types/events.js';
import type { Message } from '../types/message.js';
export interface StreamContext {
    /** Accumulated text deltas for the current turn (text content) */
    textAcc: string;
    /** Accumulated thinking deltas for the current turn */
    thinkingAcc: string;
    thinkingStartTs: number;
    /** Streaming tool uses: index → partial input display */
    toolUses: StreamingToolUse[];
    /** Whether the current block is a tool_use (for state transitions) */
    currentBlockType: 'text' | 'thinking' | 'tool_use' | null;
}
export interface StreamingToolUse {
    index: number;
    name: string;
    /** Accumulated partial JSON input */
    partialInput: string;
}
export type SpinnerMode = 'idle' | 'requesting' | 'thinking' | 'responding' | 'tool-input' | 'tool-use';
/**
 * Handle a single QueryEvent, calling the appropriate callback.
 *
 * Callbacks are all functional updaters (same pattern as useState functional form):
 *   f: (current: T) => T
 * which the caller applies to their state.
 */
export declare function handleMessageFromStream(event: QueryEvent, callbacks: {
    /** Append a final message to the message list */
    onMessage: (message: Message) => void;
    /** Append completed tool results (tool_start+tool_end pair) */
    onToolResult: (result: ToolResultDisplay) => void;
    /** Update streaming text (functional updater) */
    onStreamingText: (f: (current: string | null) => string | null) => void;
    /** Update streaming thinking block (functional updater) */
    onStreamingThinking: (f: (current: StreamingThinkingState | null) => StreamingThinkingState | null) => void;
    /** Update streaming tool inputs (functional updater) */
    onStreamingToolUses: (f: (current: StreamingToolUse[]) => StreamingToolUse[]) => void;
    /** Set spinner/status line mode */
    onStreamMode: (mode: SpinnerMode) => void;
    /** Add to response length counter (for animated token count) */
    onUpdateLength: (added: number) => void;
    /** Track start of a multi-request API turn (for TTFT tracking) */
    onApiMetrics?: (ttftMs: number) => void;
    /** Remove a message from the list (e.g., tombstone) */
    onTombstone?: (message: Message) => void;
    /** Track tool input by toolId (for diff generation at tool_end) */
    onToolStart?: (toolId: string, toolName: string, input: Record<string, unknown>) => void;
}): void;
export interface StreamingThinkingState {
    thinking: string;
    isStreaming: boolean;
    elapsed: number;
}
export interface ToolResultDisplay {
    toolId: string;
    toolName: string;
    result: string;
    isError: boolean;
    /** Human-readable title from the tool's return (e.g. "Read: foo.py (lines 1-200 of 2000)") */
    title?: string;
    newMessages?: Message[];
    contextModifier?: (ctx: any) => any;
    turn: number;
}
//# sourceMappingURL=handleMessageFromStream.d.ts.map