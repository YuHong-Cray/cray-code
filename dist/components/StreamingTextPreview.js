import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Text, Box } from 'ink';
import { Markdown } from './Markdown.js';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE } from '../constants/figures.js';
export const StreamingTextPreview = ({ text, dimmed = false }) => {
    // Only show complete lines (ending with \n), hide partial last line
    const lastNewline = text.lastIndexOf('\n');
    const visibleText = lastNewline >= 0
        ? text.substring(0, lastNewline + 1)
        : null;
    // Show a brief hint for the partial line being written
    const partialLine = lastNewline >= 0 && lastNewline < text.length - 1
        ? text.substring(lastNewline + 1)
        : !visibleText ? text : null;
    if (!visibleText && !partialLine)
        return null;
    const lines = visibleText
        ? visibleText.split('\n').filter(l => l.trim())
        : [];
    return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [lines.map((line, i) => (_jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: dimmed ? CRAY_THEME.dimmed : CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Markdown, { children: line }) })] }, `stream-${i}`))), partialLine && partialLine.trim() && (_jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { dimColor: true, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Text, { dimColor: true, italic: true, children: partialLine }) })] }))] }));
};
//# sourceMappingURL=StreamingTextPreview.js.map