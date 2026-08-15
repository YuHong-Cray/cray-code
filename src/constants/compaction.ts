/**
 * compaction.ts — Shared compaction/token tuning constants for Cray Code.
 *
 * Single source of truth so `query.ts`, `queryStream.ts`, and
 * `services/compact.ts` never drift apart on context-budget parameters.
 */

/** Rough estimate: 1 token ≈ 4 characters (a lower bound, not an exact count). */
export const CHARS_PER_TOKEN = 4;

/** Auto-compact when estimated tokens exceed this threshold. */
export const AUTO_COMPACT_THRESHOLD = 36_000;

/** Max chars per single tool result before truncation. */
export const MAX_TOOL_RESULT_CHARS = 8_000;

/** Entries kept at full resolution during snip compaction. */
export const COMPACT_KEEP_LAST = 6;

/** Max chars for recent tool results during compaction. */
export const COMPACT_MAX_RESULT = 1500;

/** Max chars for old tool results during compaction. */
export const COMPACT_MAX_OLD_RESULT = 800;
