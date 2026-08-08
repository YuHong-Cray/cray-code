/**
 * events.ts — Query event types for Cray Code.
 *
 * Mirrors Claude Code's pattern: query() yields typed events that the
 * React/Ink REPL consumes via for-await and dispatches to state updates via
 * handleMessageFromStream().
 *
 * Events flow:
 *   request_start
 *   → stream_event (stream_request_start)
 *   → stream_event (message_start)        [TTFT recorded]
 *   → stream_event (content_block_start)  [text/thinking/tool_use]
 *   → stream_event (content_block_delta)  [repeated for each chunk]
 *   → stream_event (content_block_stop)
 *   → stream_event (message_stop)
 *   → tool_start → tool_end  [per tool_use]
 *   → turn_end
 *   → [repeat for multi-turn tool loops]
 *   → done
 */

import type { Message, TokenUsage } from './message.js';
import type {
  LLMStreamEvent,
  LLMContentBlock,
  LLMDelta,
} from '../services/llm.js';

// ─── Stream Event (wrapper) ──────────────────────────────────────────────

export interface StreamWrapperEvent {
  type: 'stream_event';
  event: LLMStreamEvent;
  /** Time-to-first-token in ms (set on message_start) */
  ttftMs?: number;
}

// ─── Thinking Events ──────────────────────────────────────────────────────

export interface ThinkingDoneEvent {
  type: 'thinking_done';
  fullText: string;
  elapsed: number;
  turn: number;
}

// ─── Text Events ─────────────────────────────────────────────────────────

export interface TextDeltaEvent {
  type: 'text_delta';
  text: string;
  turn: number;
}

// ─── Tool Events ─────────────────────────────────────────────────────────

export interface ToolStartEvent {
  type: 'tool_start';
  toolId: string;
  toolName: string;
  input: Record<string, unknown>;
  turn: number;
}

export interface ToolProgressEvent {
  type: 'tool_progress';
  toolId: string;
  toolName: string;
  output: string;
  turn: number;
}

export interface ToolEndEvent {
  type: 'tool_end';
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

// ─── Turn Events ─────────────────────────────────────────────────────────

export interface TurnEndEvent {
  type: 'turn_end';
  turn: number;
  usage: TokenUsage;
  totalInputTokens: number;
  totalOutputTokens: number;
}

// ─── Lifecycle Events ─────────────────────────────────────────────────────

export interface RequestStartEvent {
  type: 'request_start';
  turn: number;
  model: string;
}

export interface ErrorEvent {
  type: 'error';
  message: string;
}

export interface CancelledEvent {
  type: 'cancelled';
  message?: string;
}

export interface DoneEvent {
  type: 'done';
  messages: Message[];
  totalTurns: number;
  /** Total elapsed time in milliseconds (from start to done) */
  elapsedMs?: number;
  /** Total input tokens across all turns */
  totalInputTokens?: number;
  /** Total output tokens across all turns */
  totalOutputTokens?: number;
}

// ─── Permission Events ────────────────────────────────────────────────────

export interface PermissionAskEvent {
  type: 'permission_ask';
  toolName: string;
  message: string;
  /** The UI must resolve this promise with the user's answer */
  resolve: (answer: 'allow' | 'deny' | 'allowAll') => void;
}

// ─── Verification Events ──────────────────────────────────────────────────

export interface VerificationEvent {
  type: 'verification';
  phase: 'start' | 'done';
  message?: string;
}

// ─── Final Message Events (from done → handleMessageFromStream) ───────────

/** Yields individual messages from the done event for clean React integration */
export interface AssistantMessageEvent {
  type: 'assistant';
  message: Message;
  /** Thinking metadata from the turn */
  thinkingElapsed?: number;
  thinkingSummary?: string;
}

export interface UserMessageEvent {
  type: 'user';
  message: Message;
}

// ─── Union Type ──────────────────────────────────────────────────────────

export type QueryEvent =
  | StreamWrapperEvent
  | ThinkingDoneEvent
  | TextDeltaEvent
  | ToolStartEvent
  | ToolProgressEvent
  | ToolEndEvent
  | TurnEndEvent
  | RequestStartEvent
  | ErrorEvent
  | CancelledEvent
  | DoneEvent
  | PermissionAskEvent
  | VerificationEvent
  | AssistantMessageEvent
  | UserMessageEvent;
