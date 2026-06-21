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
export {};
//# sourceMappingURL=events.js.map