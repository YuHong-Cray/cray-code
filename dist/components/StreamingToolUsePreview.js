import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
export const StreamingToolUsePreview = ({ toolName, partialInput, }) => {
    // Show a preview of the partial JSON input
    const preview = partialInput.length > 0
        ? formatPartialJson(partialInput, 80)
        : '{}';
    return (_jsxs(Box, { marginLeft: 2, marginBottom: 1, children: [_jsx(Text, { color: CRAY_THEME.warning, children: "  λ " }), _jsx(Text, { bold: true, color: CRAY_THEME.accent, children: toolName }), _jsx(Text, { dimColor: true, children: ` (${preview}...)` })] }));
};
/** Format partial JSON string for display — truncate and show trailing indicator */
function formatPartialJson(partial, maxLen) {
    // Show only first line (most tool inputs are single-line JSON)
    const firstLine = partial.split('\n')[0] ?? partial;
    if (firstLine.length <= maxLen)
        return firstLine;
    return firstLine.slice(0, maxLen - 3) + '...';
}
//# sourceMappingURL=StreamingToolUsePreview.js.map