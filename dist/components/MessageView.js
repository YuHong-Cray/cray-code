import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { Text, Box } from 'ink';
import { ThinkingBlock } from './ThinkingBlock.js';
export const MessageView = ({ message, index }) => {
    if (message.role === 'user') {
        const text = typeof message.content === 'string'
            ? message.content
            : message.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
        return (_jsx(Box, { marginY: 1, flexDirection: "column", children: _jsxs(Text, { bold: true, color: "#A29BFE", children: ["Cray> ", text.slice(0, 500)] }) }, message.id));
    }
    // System messages — render as dim informational text (command results, status, etc.)
    if (message.role === 'system') {
        const sysText = typeof message.content === 'string'
            ? message.content
            : Array.isArray(message.content)
                ? message.content.map((c) => (typeof c === 'string' ? c : c.text ?? '')).join('')
                : String(message.content ?? '');
        if (!sysText.trim())
            return null;
        return (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsx(Text, { color: "#636E72", children: sysText }) }, message.id));
    }
    // Assistant message
    const content = Array.isArray(message.content) ? message.content : [{ type: 'text', text: String(message.content) }];
    return (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: content.map((block, bi) => {
            switch (block.type) {
                case 'thinking':
                    return _jsx(ThinkingBlock, { thinking: block.thinking ?? '' }, `t-${bi}`);
                case 'text':
                    return (_jsx(Box, { children: _jsx(Text, { children: block.text }) }, `x-${bi}`));
                case 'tool_use':
                    return (_jsx(Box, { marginLeft: 2, children: _jsxs(Text, { color: "#74B9FF", children: ["  \uD83D\uDD27 ", block.name, "(", JSON.stringify(block.input).slice(0, 80), ")"] }) }, `tu-${bi}`));
                case 'tool_result': {
                    const resultText = typeof block.content === 'string'
                        ? block.content
                        : block.content?.map((c) => c.text ?? '').join('') ?? '';
                    const short = resultText.slice(0, 120).replace(/\n/g, ' ');
                    return (_jsx(Box, { marginLeft: 4, children: _jsxs(Text, { dimColor: true, children: [short, resultText.length > 120 ? '...' : ''] }) }, `tr-${bi}`));
                }
                default:
                    return null;
            }
        }) }, message.id));
};
//# sourceMappingURL=MessageView.js.map