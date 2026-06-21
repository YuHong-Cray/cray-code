/**
 * figures.ts — Unified Unicode character definitions for Cray Code output.
 *
 * Referenced from Claude Code's constants/figures.ts. Platform-aware
 * symbols ensure correct rendering on macOS, Windows, and Linux terminals.
 */
import { env } from 'process';
/** Main dot indicator for assistant messages. macOS uses a vertically-centered ⏺ */
export const BLACK_CIRCLE = env.platform === 'darwin' ? '⏺' : '●';
/** ∴ — Used as prefix for collapsed thinking blocks */
export const THEREFORE = '∴';
/** ⌿ — Message response left indent prefix */
export const MESSAGE_RESPONSE_PREFIX = '⎿';
/** · — Bullet operator for separators (model · time, etc.) */
export const BULLET_OPERATOR = '·';
/** ↯ — Fast mode indicator */
export const LIGHTNING_BOLT = '↯';
/** ▎ — Left one-quarter block, used as blockquote line prefix */
export const BLOCKQUOTE_BAR = '▎';
/** ━ — Heavy box-drawing horizontal */
export const HEAVY_HORIZONTAL = '━';
/** ✓ — Checkmark */
export const CHECKMARK = '✓︎';
/** ✗ — Cross mark */
export const CROSS_MARK = '✗';
/** ⚑ — Issue flag indicator */
export const FLAG_ICON = '⚑';
/** ▶ — Play icon */
export const PLAY_ICON = '▶';
/** ⏸ — Pause icon */
export const PAUSE_ICON = '⏸';
// ─── Effort indicators ──────────────────────────────────────────
export const EFFORT_LOW = '○'; // ○
export const EFFORT_MEDIUM = '◐'; // ◐
export const EFFORT_HIGH = '●'; // ●
export const EFFORT_MAX = '◉'; // ◉
// ─── Review state indicators ────────────────────────────────────
export const DIAMOND_OPEN = '◇'; // ◇ — running
export const DIAMOND_FILLED = '◆'; // ◆ — completed/failed
//# sourceMappingURL=figures.js.map