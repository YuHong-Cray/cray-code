import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
/**
 * ThinkingBlock — renders model thinking inline like Claude Code.
 *
 * Streaming mode:
 *   Thought for 3s
 *   最后一行思考内容不断更新...
 *
 * Finished (collapsed):
 *   Thought for 7s > 第一行思考内容
 */
import { useState } from 'react';
import { Text, Box } from 'ink';
export const ThinkingBlock = ({ lastLine, elapsed, started, finished, completeElapsed, firstLine }) => {
    const [expanded, setExpanded] = useState(false);
    const displayElapsed = finished ? (completeElapsed ?? elapsed) : elapsed;
    const summary = (firstLine || lastLine)?.trim();
    if (!started)
        return null;
    const arrow = expanded ? 'v' : '>';
    // Finished + collapsed: one-line summary
    if (finished && !expanded) {
        return (_jsx(Box, { children: _jsxs(Text, { dimColor: true, children: ["Thought for ", displayElapsed, "s ", arrow, ' ', summary?.length > 120 ? summary.slice(0, 117) + '...' : summary] }) }));
    }
    // Streaming or expanded: header + only the current last line
    const displayLine = lastLine.split('\n').pop() || '';
    return (_jsxs(Box, { flexDirection: "column", children: [_jsxs(Text, { dimColor: true, children: ["Thought for ", displayElapsed, "s", ' ', finished ? arrow : ''] }), displayLine && (_jsx(Text, { dimColor: true, children: displayLine }))] }));
};
//# sourceMappingURL=ThinkingBlock.js.map