import { jsx as _jsx } from "react/jsx-runtime";
import { Box, Text } from 'ink';
import { BULLET_OPERATOR } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
// ─── Helpers ────────────────────────────────────────────────────
function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function formatModel(model) {
    // Shorten common model names for display
    if (model.includes('claude')) {
        const parts = model.split('-');
        // e.g. "claude-sonnet-4-6" → "Sonnet 4.6"
        const name = parts[1] ? parts[1].charAt(0).toUpperCase() + parts[1].slice(1) : model;
        const version = parts.slice(2).join('.');
        return `${name} ${version}`;
    }
    // For non-Claude models, use the raw model string, truncated
    return model.length > 30 ? model.slice(0, 27) + '...' : model;
}
// ─── Component ─────────────────────────────────────────────────
export const MessageTimestamp = ({ model, timestamp, alwaysShow }) => {
    if (!alwaysShow && !model && !timestamp)
        return null;
    const parts = [];
    if (model)
        parts.push(formatModel(model));
    if (timestamp)
        parts.push(formatTime(timestamp));
    if (parts.length === 0)
        return null;
    return (_jsx(Box, { flexDirection: "row", justifyContent: "flex-end", gap: 1, marginTop: 1, children: _jsx(Text, { color: CRAY_THEME.dimmed, children: parts.join(` ${BULLET_OPERATOR} `) }) }));
};
//# sourceMappingURL=MessageTimestamp.js.map