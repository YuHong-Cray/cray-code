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
export {};
//# sourceMappingURL=events.js.map