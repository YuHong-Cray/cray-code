/**
 * events.ts — Query event types for Cray Code.
 *
 * Mirrors Claude Code's pattern: query() yields typed events that the
 * React/Ink REPL consumes via for-await and dispatches to state updates.
 *
 * Event flow:
 *   thinking_delta (repeat) → text_delta (repeat) → tool_use → tool_result
 *   → [repeat tool_use/tool_result per turn] → done
 */

import type { Message, TokenUsage, ToolUseContent } from './message.js';

// ─── Thinking Events ──────────────────────────────────────────────────

export interface ThinkingDeltaEvent {
  type: 'thinking_delta';
  text: string;
  turn: number;
}

export interface ThinkingDoneEvent {
  type: 'thinking_done';
  fullText: string;
  elapsed: number;
  turn: number;
}

// ─── Text Events ──────────────────────────────────────────────────────

export interface TextDeltaEvent {
  type: 'text_delta';
  text: string;
  turn: number;
}

// ─── Tool Events ──────────────────────────────────────────────────────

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
  newMessages?: Message[];
  contextModifier?: (ctx: any) => any;
  turn: number;
}

// ─── Turn Events ──────────────────────────────────────────────────────

export interface TurnEndEvent {
  type: 'turn_end';
  turn: number;
  usage: TokenUsage;
  totalInputTokens: number;
  totalOutputTokens: number;
}

// ─── Lifecycle Events ──────────────────────────────────────────────────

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
}

// ─── Permission Events ────────────────────────────────────────────────

export interface PermissionAskEvent {
  type: 'permission_ask';
  toolName: string;
  message: string;
  /** The UI must resolve this promise with the user's answer */
  resolve: (answer: 'allow' | 'deny' | 'allowAll') => void;
}

// ─── Verification Events ──────────────────────────────────────────────

export interface VerificationEvent {
  type: 'verification';
  phase: 'start' | 'done';
  message?: string;
}

// ─── Union Type ───────────────────────────────────────────────────────

export type QueryEvent =
  | ThinkingDeltaEvent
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
  | VerificationEvent;
