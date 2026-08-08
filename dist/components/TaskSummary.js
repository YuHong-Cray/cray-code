import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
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
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE, HEAVY_HORIZONTAL } from '../constants/figures.js';
import { DiffBlock, formatStats } from './DiffBlock.js';
// ─── Component ─────────────────────────────────────────────────
export const TaskSummary = React.memo(({ data, terminalWidth = 80, diffsExpanded = false, }) => {
    const { files, duration, totalTurns, totalInputTokens, totalOutputTokens, description, thinkingElapsed } = data;
    const totalAdded = files.reduce((sum, f) => sum + (f.diff?.added ?? 0), 0);
    const totalRemoved = files.reduce((sum, f) => sum + (f.diff?.removed ?? 0), 0);
    return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, borderStyle: "round", borderColor: CRAY_THEME.primary, paddingLeft: 1, paddingRight: 1, marginTop: 1, children: [description ? (_jsx(Box, { marginBottom: 1, children: _jsx(Text, { bold: true, color: CRAY_THEME.primaryLight, children: description }) })) : null, files.length > 0 && (_jsxs(_Fragment, { children: [_jsx(Box, { marginBottom: 1, children: _jsxs(Text, { bold: true, color: CRAY_THEME.text, children: ['📁 ', "Files Changed", files.some(f => f.diff) ? _jsx(Text, { dimColor: true, children: "  (o to toggle diffs)" }) : null] }) }), files.map((f, i) => (_jsxs(Box, { flexDirection: "column", marginLeft: 1, marginBottom: 1, children: [_jsxs(Box, { children: [_jsx(Text, { color: CRAY_THEME.success, children: BLACK_CIRCLE }), _jsxs(Text, { color: CRAY_THEME.text, children: [" ", f.file] }), _jsxs(Text, { dimColor: true, children: ["  (", f.tool, ")"] }), f.diff && (_jsxs(Text, { color: CRAY_THEME.accent, children: ["  ", formatStats(f.diff)] }))] }), f.detail ? (_jsx(Box, { marginLeft: 3, children: _jsx(Text, { color: CRAY_THEME.dimmed, wrap: "wrap", children: f.detail }) })) : null, diffsExpanded && f.diff && (_jsx(DiffBlock, { diff: f.diff, filePath: f.file, operation: f.tool === 'write' || f.tool === 'create' ? 'write' : 'edit', terminalWidth: terminalWidth, expanded: true }))] }, i)))] })), (totalAdded > 0 || totalRemoved > 0 || totalTurns != null || totalInputTokens != null || duration || thinkingElapsed != null) && (_jsxs(_Fragment, { children: [_jsx(Box, { marginY: 1, width: terminalWidth, overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: HEAVY_HORIZONTAL.repeat(Math.min(40, Math.max(10, terminalWidth - 6))) }) }), _jsx(Box, { marginBottom: 1, children: _jsxs(Text, { bold: true, color: CRAY_THEME.text, children: ['📊 ', "Summary"] }) }), files.length > 0 && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { color: CRAY_THEME.text, children: [files.length, " file", files.length !== 1 ? 's' : '', " modified"] }) })), totalAdded > 0 && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { color: CRAY_THEME.success, children: ["+", totalAdded, " line", totalAdded !== 1 ? 's' : '', " added"] }) })), totalRemoved > 0 && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { color: CRAY_THEME.error, children: ["-", totalRemoved, " line", totalRemoved !== 1 ? 's' : '', " removed"] }) })), totalTurns != null && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { dimColor: true, children: [totalTurns, " turn", totalTurns !== 1 ? 's' : '', " taken"] }) })), totalInputTokens != null && totalOutputTokens != null && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { dimColor: true, children: [totalInputTokens + totalOutputTokens, " total tokens  (", totalInputTokens, " in / ", totalOutputTokens, " out)"] }) })), thinkingElapsed != null && thinkingElapsed > 0 && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { dimColor: true, children: ["Thought for ", thinkingElapsed >= 60
                                    ? `${Math.floor(thinkingElapsed / 60)}m ${Math.round(thinkingElapsed % 60)}s`
                                    : `${thinkingElapsed.toFixed(1)}s`] }) })), duration && (_jsx(Box, { marginLeft: 1, children: _jsxs(Text, { dimColor: true, children: ["Duration: ", duration] }) }))] }))] }));
});
//# sourceMappingURL=TaskSummary.js.map