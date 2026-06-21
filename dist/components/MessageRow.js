import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * MessageRow — Unified message renderer.
 *
 * Delegates rendering to sub-components based on content block type.
 * Handles: text (Markdown), thinking (ThinkingBlock), tool_use (ToolCallBlock),
 * tool_result, and images.
 *
 * Claude Code pattern: components/MessageRow.tsx is a single renderer
 * that delegates to sub-renderers per block type.
 */
import React from 'react';
import { Text, Box } from 'ink';
import { ThinkingBlock } from './ThinkingBlock.js';
import { ToolCallBlock } from './ToolCallBlock.js';
import { Markdown } from './Markdown.js';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE } from '../constants/figures.js';
/** Render a single content block from an assistant message */
function renderAssistantBlock(block, blockIndex, thinkingExpanded, thinkingMeta) {
    // Thinking block
    if (block.type === 'thinking') {
        const elapsed = thinkingMeta?.elapsed != null ? thinkingMeta.elapsed / 1000 : undefined;
        return (_jsx(ThinkingBlock, { thinking: block.thinking ?? '', expanded: thinkingExpanded, elapsed: elapsed }, `t-${blockIndex}`));
    }
    // Thinking summary (shown before the thinking block)
    if (thinkingMeta?.summary) {
        // Summary is rendered separately as a dim italic line
    }
    // Text block
    if (block.type === 'text') {
        const text = (block.text ?? '').trim();
        if (!text)
            return null;
        // Skip placeholder text
        if (text === 'Verification completed.' || text === 'Verification complete')
            return null;
        return (_jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Markdown, { children: text }) })] }, `x-${blockIndex}`));
    }
    // Tool use block
    if (block.type === 'tool_use') {
        const label = getToolDisplayLabel(block.name, block.input);
        return (_jsx(ToolCallBlock, { toolName: block.name, input: block.input, status: "done", label: label }, `tu-${blockIndex}`));
    }
    // Tool result block (from user messages after tool execution)
    if (block.type === 'tool_result') {
        const resultText = typeof block.content === 'string'
            ? block.content
            : block.content?.map((c) => c.text ?? '').join('') ?? '';
        const short = resultText.slice(0, 150).replace(/\n/g, ' ');
        return (_jsx(Box, { marginLeft: 4, children: _jsxs(Text, { dimColor: true, children: [short, resultText.length > 150 ? '...' : ''] }) }, `tr-${blockIndex}`));
    }
    return null;
}
/** Get human-readable label for a tool call */
function getToolDisplayLabel(toolName, input) {
    if (!input)
        return toolName;
    const t = toolName.toLowerCase();
    if (t === 'read' || t === 'file_read' || t === 'notebook_read') {
        return `Read ${String(input.file_path ?? input.notebook_path ?? 'file')}`;
    }
    if (t === 'write' || t === 'file_edit') {
        return `${toolName} ${String(input.file_path ?? 'file')}`;
    }
    if (t === 'bash' || t === 'shell') {
        const cmd = String(input.command ?? input.cmd ?? '');
        return `Bash: ${cmd.slice(0, 60)}${cmd.length > 60 ? '...' : ''}`;
    }
    if (t === 'glob') {
        return `Glob: ${String(input.pattern ?? '')}`;
    }
    if (t === 'grep') {
        return `Grep: ${String(input.pattern ?? '')}`;
    }
    if (t === 'web_fetch') {
        return `Fetch: ${String(input.url ?? '').slice(0, 60)}`;
    }
    if (t === 'web_search') {
        return `Search: ${String(input.query ?? '').slice(0, 60)}`;
    }
    if (t === 'agent' || t === 'task') {
        return `Agent: ${String(input.description ?? input.prompt ?? '').slice(0, 60)}`;
    }
    if (t === 'todo_write' || t === 'todos') {
        const todos = input.todos;
        if (todos?.length) {
            const done = todos.filter(td => td.status === 'completed').length;
            return `Todos: ${done}/${todos.length} done`;
        }
    }
    if (t === 'edit') {
        return `Edit: ${String(input.file_path ?? 'file')}`;
    }
    return toolName;
}
/**
 * Main MessageRow component.
 * Renders user and assistant messages with all content blocks.
 */
export const MessageRow = React.memo(({ message, index, thinkingExpanded = false, }) => {
    // User messages
    if (message.role === 'user') {
        // Skip tool_result user messages (rendered inline with tool calls)
        const isToolResult = Array.isArray(message.content) &&
            message.content.some((c) => c.type === 'tool_result');
        if (isToolResult)
            return null;
        const text = typeof message.content === 'string'
            ? message.content
            : Array.isArray(message.content)
                ? message.content
                    .filter((c) => c.type === 'text')
                    .map((c) => c.text)
                    .join('')
                : '';
        const hasImages = Array.isArray(message.content) &&
            message.content.filter((c) => c.type === 'image').length > 0;
        if (!text && !hasImages)
            return null;
        return (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsxs(Box, { flexDirection: "column", children: [text ? (_jsxs(Text, { bold: true, color: CRAY_THEME.primary, wrap: "wrap", children: ["Cray> ", text.slice(0, 500)] })) : null, hasImages ? (_jsx(Box, { marginTop: 1, children: _jsxs(Text, { color: CRAY_THEME.success, children: ["\uD83D\uDCF7 ", message.content.filter((c) => c.type === 'image').length, " image(s) attached"] }) })) : null] }) }, message.id || `u-${index}`));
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
        return (_jsx(Box, { flexDirection: "column", marginBottom: 1, children: _jsxs(Box, { flexDirection: "row", children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.dimmed, children: "\u25C6" }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Text, { color: CRAY_THEME.dimmed, children: sysText }) })] }) }, message.id || `sys-${index}`));
    }
    // Assistant messages
    const blocks = Array.isArray(message.content)
        ? message.content
        : [{ type: 'text', text: String(message.content) }];
    // Extract thinking metadata
    const thinkingMeta = {
        elapsed: message._thinkingElapsed,
        summary: message._thinkingSummary,
    };
    return (_jsxs(Box, { flexDirection: "column", marginBottom: 1, children: [thinkingMeta.summary && (_jsxs(Box, { flexDirection: "row", marginBottom: 1, children: [_jsx(Box, { flexShrink: 0, minWidth: 2, marginRight: 1, children: _jsx(Text, { color: CRAY_THEME.text, children: BLACK_CIRCLE }) }), _jsx(Box, { flexShrink: 1, children: _jsx(Text, { dimColor: true, italic: true, children: thinkingMeta.summary }) })] })), blocks.map((block, bi) => renderAssistantBlock(block, bi, thinkingExpanded, thinkingMeta)), message.model && message.timestamp && (_jsx(Box, { flexDirection: "row", justifyContent: "flex-end", marginTop: 1, children: _jsxs(Text, { color: CRAY_THEME.dimmed, children: [message.model.split('-').slice(1).join('-'), " \u00B7 ", new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })] }) }))] }, message.id || `a-${index}`));
});
//# sourceMappingURL=MessageRow.js.map