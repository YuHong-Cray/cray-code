import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * MessageResponse — Unified message indent prefix component.
 *
 * Wraps assistant responses and system messages with a consistent
 * left indent using the ⌿ (U+23BF) character.
 *
 * Uses React Context to prevent nested ⎿ characters — when a
 * MessageResponse is rendered inside another MessageResponse,
 * the inner one renders without the prefix.
 *
 * Referenced from Claude Code's MessageResponse.tsx.
 */
import { createContext, useContext } from 'react';
import { Box, Text } from 'ink';
import { MESSAGE_RESPONSE_PREFIX } from '../constants/figures.js';
// ─── Context ────────────────────────────────────────────────────
const MessageResponseContext = createContext(false);
// ─── Component ─────────────────────────────────────────────────
export function MessageResponse({ children, height }) {
    const isNested = useContext(MessageResponseContext);
    // Nested: render children directly (no double prefix)
    if (isNested) {
        return _jsx(_Fragment, { children: children });
    }
    const content = (_jsx(MessageResponseContext.Provider, { value: true, children: _jsxs(Box, { flexDirection: "row", height: height, overflowY: "hidden", children: [_jsx(Box, { flexShrink: 0, children: _jsxs(Text, { dimColor: true, children: ["  ", MESSAGE_RESPONSE_PREFIX, "  "] }) }), _jsx(Box, { flexShrink: 1, flexGrow: 1, children: children })] }) }));
    return content;
}
/**
 * Version without the indent prefix — used for assistant text that
 * should render inline with a dot indicator instead.
 */
export function MessageResponsePlain({ children }) {
    const isNested = useContext(MessageResponseContext);
    if (isNested) {
        return _jsx(_Fragment, { children: children });
    }
    return (_jsx(MessageResponseContext.Provider, { value: true, children: _jsx(Box, { flexShrink: 1, flexGrow: 1, children: children }) }));
}
//# sourceMappingURL=MessageResponse.js.map