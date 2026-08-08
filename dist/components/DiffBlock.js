import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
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
import React, { useState } from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
import { MESSAGE_RESPONSE_PREFIX } from '../constants/figures.js';
// ─── Constants ───────────────────────────────────────────────────
const AUTO_EXPAND_MAX_LINES = 20;
const TRUNCATE_AFTER_LINES = 200;
// ─── Component ─────────────────────────────────────────────────
export const DiffBlock = React.memo(({ diff, filePath, operation, terminalWidth = 80, expanded: controlledExpanded, }) => {
    const totalDiffLines = diff.hunks.reduce((sum, h) => sum + h.lines.length, 0);
    const shouldAutoExpand = totalDiffLines <= AUTO_EXPAND_MAX_LINES;
    // Use controlled prop if provided, otherwise internal state
    const [internalExpanded, setInternalExpanded] = useState(shouldAutoExpand);
    const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
    const stats = formatStats(diff);
    const sepWidth = Math.max(terminalWidth - 4, 40);
    // Collapsed view: one line with ⎿ prefix and stats
    if (!expanded) {
        return (_jsx(Box, { marginLeft: 2, marginBottom: 1, children: _jsxs(Text, { dimColor: true, italic: true, children: [MESSAGE_RESPONSE_PREFIX, "  ", filePath, " \u2014 ", stats, "  (o to expand)"] }) }));
    }
    // Expanded view: Claude Code style diff
    const opLabel = operation === 'write' || operation === 'create' ? 'New file'
        : operation === 'edit' ? 'Edit'
            : operation === 'overwrite' ? 'Overwrite' : operation;
    return (_jsxs(Box, { flexDirection: "column", marginLeft: 2, marginBottom: 1, children: [_jsx(Box, { children: _jsxs(Text, { dimColor: true, italic: true, children: [MESSAGE_RESPONSE_PREFIX, "  ", filePath, " \u2014 ", stats] }) }), _jsx(Box, { width: terminalWidth, overflowX: "hidden", children: _jsxs(Text, { dimColor: true, children: [MESSAGE_RESPONSE_PREFIX, '─'.repeat(Math.max(2, sepWidth - opLabel.length - 4)), " ", opLabel] }) }), _jsx(Box, { marginLeft: 2, children: _jsx(Text, { bold: true, color: CRAY_THEME.text, children: filePath }) }), _jsx(Box, { marginLeft: 2, overflowX: "hidden", children: _jsx(Text, { dimColor: true, children: '╌'.repeat(sepWidth) }) }), _jsx(Box, { flexDirection: "column", children: renderDiffLines(diff, TRUNCATE_AFTER_LINES, totalDiffLines) })] }));
});
// ─── Render helpers ──────────────────────────────────────────────
function renderDiffLines(diff, maxLines, totalLines) {
    let linesRendered = 0;
    const nodes = [];
    let truncated = false;
    for (const hunk of diff.hunks) {
        if (truncated)
            break;
        for (const line of hunk.lines) {
            if (linesRendered >= maxLines) {
                truncated = true;
                break;
            }
            // Format line numbers like Claude Code: right-aligned 4-char field
            const lineNum = line.type === 'add'
                ? (line.newLineNo != null ? String(line.newLineNo) : '')
                : (line.oldLineNo != null ? String(line.oldLineNo) : '');
            const lineNoStr = ` ${lineNum.padStart(3)}`;
            const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
            const color = line.type === 'add'
                ? CRAY_THEME.success
                : line.type === 'del'
                    ? CRAY_THEME.error
                    : CRAY_THEME.dimmed;
            nodes.push(_jsxs(Box, { flexDirection: "row", children: [_jsx(Text, { color: CRAY_THEME.dimmed, children: lineNoStr }), _jsxs(Text, { color: color, wrap: "wrap", children: [prefix, " ", line.text] })] }, `l-${linesRendered}`));
            linesRendered++;
        }
    }
    if (truncated) {
        nodes.push(_jsx(Box, { children: _jsxs(Text, { dimColor: true, children: ["\u2026 [", totalLines - maxLines, " more lines truncated]"] }) }, "truncated"));
    }
    return _jsx(_Fragment, { children: nodes });
}
// ─── Format helpers ──────────────────────────────────────────────
export function formatStats(diff) {
    const parts = [];
    if (diff.added > 0)
        parts.push(`+${diff.added}`);
    if (diff.removed > 0)
        parts.push(`-${diff.removed}`);
    if (parts.length === 0)
        return '0 changes';
    return parts.join('/') + ` line${diff.added + diff.removed !== 1 ? 's' : ''}`;
}
//# sourceMappingURL=DiffBlock.js.map