import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Text, Box } from 'ink';
export const PermissionPrompt = ({ toolName, message }) => {
    return (_jsxs(Box, { flexDirection: "column", marginY: 1, paddingLeft: 2, children: [_jsxs(Box, { children: [_jsx(Text, { color: "#FDCB6E", bold: true, children: "  \u26A1 " }), _jsx(Text, { children: message })] }), _jsxs(Box, { marginTop: 1, children: [_jsxs(Box, { marginRight: 2, children: [_jsx(Text, { color: "#6C5CE7", bold: true, children: "[Y]" }), _jsx(Text, { children: " Yes" })] }), _jsxs(Box, { marginRight: 2, children: [_jsx(Text, { color: "#6C5CE7", bold: true, children: "[A]" }), _jsx(Text, { children: " Always" })] }), _jsxs(Box, { marginRight: 2, children: [_jsx(Text, { color: "#6C5CE7", bold: true, children: "[N]" }), _jsx(Text, { children: " No" })] })] }), _jsx(Text, { dimColor: true, children: "  Press Y / A / N or Esc" })] }));
};
//# sourceMappingURL=PermissionPrompt.js.map