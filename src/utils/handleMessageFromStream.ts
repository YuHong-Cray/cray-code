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
import type { Message, ContentBlock, ToolUseContent } from '../types/message.js';

// ─── Streaming State Types ────────────────────────────────────────────────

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

export type SpinnerMode =
  | 'idle'
  | 'requesting'
  | 'thinking'
  | 'responding'
  | 'tool-input'
  | 'tool-use';

// ─── Stream Handler ───────────────────────────────────────────────────────

/**
 * Handle a single QueryEvent, calling the appropriate callback.
 *
 * Callbacks are all functional updaters (same pattern as useState functional form):
 *   f: (current: T) => T
 * which the caller applies to their state.
 */
export function handleMessageFromStream(
  event: QueryEvent,
  callbacks: {
    /** Append a final message to the message list */
    onMessage: (message: Message) => void;
    /** Append completed tool results (tool_start+tool_end pair) */
    onToolResult: (result: ToolResultDisplay) => void;
    /** Update streaming text (functional updater) */
    onStreamingText: (f: (current: string | null) => string | null) => void;
    /** Update streaming thinking block (functional updater) */
    onStreamingThinking: (
      f: (current: StreamingThinkingState | null) => StreamingThinkingState | null,
    ) => void;
    /** Update streaming tool inputs (functional updater) */
    onStreamingToolUses: (
      f: (current: StreamingToolUse[]) => StreamingToolUse[],
    ) => void;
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
  },
): void {
  switch (event.type) {
    // ── Stream lifecycle events ────────────────────────────────────
    case 'stream_event': {
      handleStreamEvent(event, callbacks);
      return;
    }

    // ── Non-stream final messages ──────────────────────────────────
    case 'assistant': {
      // Final assistant message: flush any pending deltas, then clear streaming state
      deltaBatcher?.flushNow(callbacks);
      callbacks.onStreamingText(() => null);
      callbacks.onStreamingThinking(() => null);
      callbacks.onStreamingToolUses(() => []);
      callbacks.onMessage(event.message);
      return;
    }

    // ── User messages ─────────────────────────────────────────────
    case 'user': {
      // User messages come from injected instructions (verification, plan mode, etc.)
      callbacks.onMessage(event.message);
      return;
    }

    // ── Tool events ───────────────────────────────────────────────
    case 'tool_start': {
      callbacks.onStreamMode('tool-use');
      callbacks.onToolStart?.(
        event.toolId,
        event.toolName,
        event.input as Record<string, unknown>,
      );
      return;
    }

    case 'tool_end': {
      callbacks.onToolResult({
        toolId: event.toolId,
        toolName: event.toolName,
        result: event.result,
        isError: event.isError,
        title: event.title,
        newMessages: event.newMessages,
        contextModifier: event.contextModifier,
        turn: event.turn,
      });
      return;
    }

    case 'tool_progress': {
      // Update live tool output in streaming display
      // (Not currently used by most tools; Bash uses writeProgress)
      return;
    }

    // ── Turn events ───────────────────────────────────────────────
    case 'turn_end': {
      // Turn boundary: used for progress tracking, no UI change needed
      return;
    }

    // ── Lifecycle events ──────────────────────────────────────────
    case 'request_start': {
      callbacks.onStreamMode('requesting');
      return;
    }

    case 'thinking_done': {
      // Thinking block completed — flush any remaining thinking deltas,
      // then mark the thinking block as done with its elapsed time.
      deltaBatcher?.flushNow(callbacks);
      callbacks.onStreamingThinking((current) => {
        if (current && current.isStreaming) {
          return {
            ...current,
            isStreaming: false,
            elapsed: event.elapsed,
          };
        }
        return current;
      });
      return;
    }

    // ── Error / Cancelled ─────────────────────────────────────────
    case 'error': {
      // Error state is handled by the REPL's error banner; no state change here
      return;
    }

    case 'cancelled': {
      deltaBatcher?.flushNow(callbacks);
      deltaBatcher = null;
      callbacks.onStreamingText(() => null);
      callbacks.onStreamingThinking(() => null);
      callbacks.onStreamingToolUses(() => []);
      callbacks.onStreamMode('idle');
      return;
    }

    // ── Done ──────────────────────────────────────────────────────
    case 'done': {
      deltaBatcher?.flushNow(callbacks);
      deltaBatcher = null;
      callbacks.onStreamingText(() => null);
      callbacks.onStreamingThinking(() => null);
      callbacks.onStreamingToolUses(() => []);
      callbacks.onStreamMode('idle');
      // Messages are yielded via onMessage during the loop, so done just
      // needs to signal completion. The REPL reads event.messages for
      // persistence/summary only.
      return;
    }

    // ── Verification ──────────────────────────────────────────────
    case 'verification': {
      // Verification phase transition — handled by REPL status line
      return;
    }

    // ── Permission ────────────────────────────────────────────────
    case 'permission_ask': {
      // Permission prompts are handled by the REPL's askState system
      return;
    }

    default:
      return;
  }
}

// ─── Stream Event Inner Handler (with delta throttling) ────────────────

/**
 * Throttled delta accumulator — batches small text/thinking/tool deltas
 * into a single React state update at ~30ms intervals (~33 fps).
 *
 * This avoids a cascade of individual setState calls when the LLM emits
 * many small deltas rapidly (common with DeepSeek thinking tokens).
 * On important stream boundaries (content_block_stop, message_stop, etc.)
 * the accumulator is flushed immediately so the UI stays in sync.
 */
function createThrottledBatcher(flushIntervalMs = 30) {
  let textAcc = '';
  let thinkingAcc = '';
  const toolInputAcc = new Map<number, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  function flush(
    callbacks: Parameters<typeof handleMessageFromStream>[1],
  ): void {
    if (textAcc) {
      const chunk = textAcc;
      textAcc = '';
      callbacks.onUpdateLength(chunk.length);
      callbacks.onStreamingText((t) => (t ?? '') + chunk);
    }
    if (thinkingAcc) {
      const chunk = thinkingAcc;
      thinkingAcc = '';
      callbacks.onUpdateLength(chunk.length);
      callbacks.onStreamingThinking((current) => ({
        thinking: (current?.thinking ?? '') + chunk,
        isStreaming: true,
        elapsed: 0,
      }));
    }
    if (toolInputAcc.size > 0) {
      const snapshot = new Map(toolInputAcc);
      toolInputAcc.clear();
      let totalLen = 0;
      for (const v of snapshot.values()) totalLen += v.length;
      callbacks.onUpdateLength(totalLen);
      callbacks.onStreamingToolUses((prev) => {
        const updated = [...prev];
        for (const [index, partialInput] of snapshot) {
          const idx = updated.findIndex((t) => t.index === index);
          if (idx >= 0) {
            updated[idx] = {
              ...updated[idx],
              partialInput: updated[idx].partialInput + partialInput,
            };
          }
        }
        return updated;
      });
    }
  }

  function scheduleFlush(
    callbacks: Parameters<typeof handleMessageFromStream>[1],
  ): void {
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        flush(callbacks);
      }, flushIntervalMs);
    }
  }

  return {
    addText(delta: string, callbacks: Parameters<typeof handleMessageFromStream>[1]): void {
      textAcc += delta;
      scheduleFlush(callbacks);
    },
    addThinking(delta: string, callbacks: Parameters<typeof handleMessageFromStream>[1]): void {
      thinkingAcc += delta;
      scheduleFlush(callbacks);
    },
    addToolInput(index: number, delta: string, callbacks: Parameters<typeof handleMessageFromStream>[1]): void {
      const existing = toolInputAcc.get(index) ?? '';
      toolInputAcc.set(index, existing + delta);
      scheduleFlush(callbacks);
    },
    flushNow(callbacks: Parameters<typeof handleMessageFromStream>[1]): void {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      flush(callbacks);
    },
  };
}

/** Module-level batcher shared across all streaming events in a turn */
let deltaBatcher: ReturnType<typeof createThrottledBatcher> | null = null;

function handleStreamEvent(
  event: Extract<QueryEvent, { type: 'stream_event' }>,
  callbacks: Parameters<typeof handleMessageFromStream>[1],
): void {
  const streamEvent = event.event;

  switch (streamEvent.type) {
    case 'message_start': {
      if (event.ttftMs != null) {
        callbacks.onApiMetrics?.(event.ttftMs);
      }
      return;
    }

    case 'content_block_start': {
      // New block starting — flush any accumulated deltas from the previous block first
      deltaBatcher?.flushNow(callbacks);
      callbacks.onStreamingText(() => null);
      const block = streamEvent.content_block;
      switch (block.type) {
        case 'thinking':
        case 'redacted_thinking':
          callbacks.onStreamMode('thinking');
          return;
        case 'text':
          callbacks.onStreamMode('responding');
          return;
        case 'tool_use': {
          callbacks.onStreamMode('tool-input');
          callbacks.onStreamingToolUses((prev) => [
            ...prev,
            { index: streamEvent.index, name: block.name, partialInput: '' },
          ]);
          return;
        }
      }
      return;
    }

    case 'content_block_delta': {
      switch (streamEvent.delta.type) {
        case 'text_delta': {
          // Route through batcher for throttled React updates
          if (!deltaBatcher) deltaBatcher = createThrottledBatcher();
          deltaBatcher.addText(streamEvent.delta.text, callbacks);
          return;
        }
        case 'input_json_delta': {
          if (!deltaBatcher) deltaBatcher = createThrottledBatcher();
          deltaBatcher.addToolInput(streamEvent.index, streamEvent.delta.partial_json, callbacks);
          return;
        }
        case 'thinking_delta': {
          if (!deltaBatcher) deltaBatcher = createThrottledBatcher();
          deltaBatcher.addThinking(streamEvent.delta.thinking, callbacks);
          return;
        }
        case 'signature_delta':
          // Signatures are cryptographic — exclude from length counter
          return;
        default:
          return;
      }
    }

    case 'content_block_stop': {
      // Block complete — flush any remaining deltas so the UI shows complete content
      deltaBatcher?.flushNow(callbacks);
      return;
    }

    case 'message_delta': {
      deltaBatcher?.flushNow(callbacks);
      callbacks.onStreamMode('responding');
      return;
    }

    case 'message_stop': {
      deltaBatcher?.flushNow(callbacks);
      deltaBatcher = null; // Reset for next message
      callbacks.onStreamMode('tool-use');
      callbacks.onStreamingToolUses(() => []);
      return;
    }

    case 'error': {
      deltaBatcher?.flushNow(callbacks);
      deltaBatcher = null;
      // LLM-level error (API auth failure, network error, provider 500, etc.)
      // Propagate to REPL so the error banner shows what went wrong.
      callbacks.onStreamingText(() => null);
      callbacks.onStreamingThinking(() => null);
      callbacks.onStreamingToolUses(() => []);
      callbacks.onStreamMode('idle');
      return;
    }

    default:
      return;
  }
}

// ─── Exported Types ───────────────────────────────────────────────────────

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
