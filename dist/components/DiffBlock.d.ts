/**
 * DiffBlock — Renders a unified diff in Claude Code style.
 *
 * Claude Code format:
 * ───────────────────────────────────────────────────────────────── Overwrite file
 *  tank_game.py
 * ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *   1  """
 *   2 -old line
 *   2 +new line
 *   3  context line
 *
 * Collapsible: auto-expand if <20 lines, collapsed otherwise.
 * Color-coded: green for added, red for removed.
 */
import React from 'react';
import type { DiffResult } from '../utils/diff.js';
interface Props {
    diff: DiffResult;
    filePath: string;
    operation: 'write' | 'edit' | 'overwrite' | 'create';
    /** Terminal width for full-width separators */
    terminalWidth?: number;
    /** If provided, use this as controlled expanded state (instead of internal) */
    expanded?: boolean;
}
export declare const DiffBlock: React.FC<Props>;
export declare function formatStats(diff: DiffResult): string;
export {};
//# sourceMappingURL=DiffBlock.d.ts.map