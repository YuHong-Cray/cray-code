/**
 * TaskSummary — Structured task completion summary for Cray Code.
 *
 * Renders after a task completes, showing:
 *   - File changes with per-file diff stats
 *   - Toggleable inline diff for each file (controlled by showDiffs prop)
 *   - Total lines added/removed
 *   - Execution duration
 *
 * Inspired by Claude Code's post-task summary format.
 */
import React from 'react';
import type { DiffResult } from '../utils/diff.js';
export interface SummaryFile {
    file: string;
    tool: string;
    detail?: string;
    diff?: DiffResult;
}
export interface TaskSummaryData {
    /** Files that were modified/created */
    files: SummaryFile[];
    /** Execution duration string (e.g. "3m 5s") */
    duration?: string;
    /** Total turns taken */
    totalTurns?: number;
}
export declare const TaskSummary: React.FC<{
    data: TaskSummaryData;
    showDiffs?: boolean;
    terminalWidth?: number;
}>;
//# sourceMappingURL=TaskSummary.d.ts.map