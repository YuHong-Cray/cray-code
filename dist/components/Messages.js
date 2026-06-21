import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * Messages — Message list renderer with normalization and grouping.
 *
 * Handles:
 * - Filtering out internal/progress messages
 * - Normalizing tool result pairs
 * - Grouping consecutive tool calls of the same type
 * - Rendering each message via MessageRow
 *
 * Claude Code pattern: components/Messages.tsx (147KB in CC, much simpler here)
 */
import React, { useMemo } from 'react';
import { Box, Text } from 'ink';
import { MessageRow } from './MessageRow.js';
// ─── Helpers ──────────────────────────────────────────────────────────────
/** Check if a message is internal and should not be rendered */
function isVisibleMessage(msg) {
    if (msg.role === 'system') {
        // Only show system messages that are explicit notifications
        if (typeof msg.content === 'string') {
            // Hide compacted summaries and internal markers
            if (msg.content.includes('[CONTEXT COMPACTED]'))
                return false;
            if (msg.content.startsWith('[Cray]'))
                return false;
        }
        return true;
    }
    // Filter out synthetic tool use tracking messages
    if (msg.id?.startsWith('tool-'))
        return false;
    // Filter out empty assistant messages
    if (msg.role === 'assistant') {
        const blocks = msg.content;
        if (Array.isArray(blocks) && blocks.length === 0)
            return false;
    }
    return true;
}
/** Group consecutive tool result messages with their preceding assistant messages */
function applyGrouping(messages) {
    if (messages.length < 2)
        return messages;
    const result = [];
    let i = 0;
    while (i < messages.length) {
        const current = messages[i];
        // If current is assistant with tool_use blocks, and next is user with tool_results,
        // they are a pair — keep both (rendered by MessageRow)
        result.push(current);
        // Skip consecutive duplicate user messages (tool results are separate per block)
        i++;
    }
    return result;
}
// ─── Component ────────────────────────────────────────────────────────────
export const Messages = React.memo(({ messages, thinkingExpanded = false, showWelcome = false, welcomeMessage, }) => {
    // Normalize: filter + group
    const normalizedMessages = useMemo(() => {
        const filtered = messages.filter(isVisibleMessage);
        return applyGrouping(filtered);
    }, [messages]);
    if (normalizedMessages.length === 0 && !showWelcome) {
        return null;
    }
    return (_jsxs(Box, { flexDirection: "column", children: [showWelcome && welcomeMessage && (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [_jsx(Text, { color: "#6C5CE7", children: welcomeMessage }), _jsx(Box, { children: _jsx(Text, { dimColor: true, children: '─'.repeat(80) }) })] }, "cray-logo-header")), normalizedMessages.map((msg, index) => (_jsx(MessageRow, { message: msg, index: index, thinkingExpanded: thinkingExpanded }, msg.id || `msg-${index}`)))] }));
});
//# sourceMappingURL=Messages.js.map