import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
/**
 * ThinkingBlock — Renders model thinking inline, Claude Code style.
 *
 * Collapsed (default, streaming or finished):
 *   ∴ Thinking  [Ctrl+O to expand]
 *
 * Expanded (press 'o' or in transcript/verbose mode):
 *   ∴ Thinking…
 *     [thinking content in dimmed markdown]
 *
 * Referenced from Claude Code's AssistantThinkingMessage.tsx.
 */
import React, { useState } from 'react';
import { Text, Box } from 'ink';
import { THEREFORE } from '../constants/figures.js';
// ─── Component ─────────────────────────────────────────────────
export const ThinkingBlock = React.memo(({ thinking, expanded: forceExpanded = false, hideInTranscript = false, showToggleHint = true, elapsed, }) => {
    const [expanded, setExpanded] = useState(forceExpanded);
    if (!thinking || hideInTranscript)
        return null;
    const isExpanded = forceExpanded || expanded;
    // Only show elapsed when it's genuinely available (> 0 seconds).
    // 0.0s is misleading — it means the timing metadata was unavailable or
    // the thinking was instantaneous (both cases: don't show anything).
    const duration = (elapsed != null && elapsed > 0) ? ` ${elapsed.toFixed(1)}s` : '';
    const tokens = ` ${Math.round(thinking.length / 4)} tokens`;
    // ── Collapsed: one line ──
    if (!isExpanded) {
        return (_jsx(Box, { children: _jsxs(Text, { dimColor: true, italic: true, children: [THEREFORE, " Thinking", duration, _jsxs(Text, { dimColor: true, children: [" \u00B7 ", tokens] }), showToggleHint && (_jsx(Text, { dimColor: true, children: "  (o to expand)" }))] }) }));
    }
    // ── Expanded: header + content ──
    return (_jsxs(Box, { flexDirection: "column", gap: 1, children: [_jsxs(Text, { dimColor: true, italic: true, children: [THEREFORE, " Thinking", duration, " \u00B7 ", tokens] }), _jsx(Box, { paddingLeft: 2, children: _jsx(Text, { dimColor: true, children: thinking.length > 2000
                        ? thinking.slice(0, 2000) + '\n…[truncated]'
                        : thinking }) })] }));
});
//# sourceMappingURL=ThinkingBlock.js.map