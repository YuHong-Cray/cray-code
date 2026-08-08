import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * ToolCallBlock — Renders a tool call and its result in Claude Code style.
 *
 * Format (status indicator colors follow semantics):
 *   ● ToolName (arg1, arg2…)      [pending — dimmed grey]
 *   ⠋ ToolName (arg1, arg2…)      [running — purple spinner]
 *   ● ToolName (arg1, arg2…)      [done — green pass]
 *   ● ToolName (error summary)     [error — red fail]
 *   ● ToolName (cancelled)         [cancelled — yellow]
 *
 * For write/edit tools, when done, shows diff stats inline:
 *   ● Write  (file.py)  +120 lines
 *
 * Uses terminal symbols instead of emoji for broader terminal compatibility.
 * Tool name is bold, arguments are dimmed in parentheses.
 *
 * Referenced from Claude Code's AssistantToolUseMessage.tsx.
 */
import React from 'react';
import { Text, Box } from 'ink';
import { BLACK_CIRCLE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';
import { formatStats } from './DiffBlock.js';
// ─── Spinner frames ─────────────────────────────────────────────
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let globalFrame = 0;
// ─── Component ─────────────────────────────────────────────────
export const ToolCallBlock = React.memo(({ toolName, input, status, result, label, diff }) => {
    const displayLabel = label || getToolLabel(toolName, input);
    const spinnerIdx = globalFrame % SPINNER_FRAMES.length;
    // Determine diff stats text for write/edit tools
    const diffStatsText = diff && status === 'done' ? `  ${formatStats(diff)}` : null;
    return (_jsxs(Box, { flexDirection: "column", marginLeft: 2, marginBottom: 1, children: [_jsxs(Box, { children: [status === 'pending' && (_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.dimmed, children: BLACK_CIRCLE }) })), status === 'running' && (_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.primary, children: SPINNER_FRAMES[spinnerIdx] }) })), status === 'done' && (_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.success, children: BLACK_CIRCLE }) })), status === 'error' && (_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.error, children: BLACK_CIRCLE }) })), status === 'cancelled' && (_jsx(Box, { minWidth: 2, children: _jsx(Text, { color: CRAY_THEME.warning, children: BLACK_CIRCLE }) })), _jsx(Text, { bold: true, color: status === 'error'
                            ? CRAY_THEME.error
                            : status === 'cancelled'
                                ? CRAY_THEME.warning
                                : CRAY_THEME.text, children: getToolFacingName(toolName) }), _jsxs(Text, { color: CRAY_THEME.dimmed, children: ["  (", displayLabel, ")"] }), diffStatsText && (_jsx(Text, { color: CRAY_THEME.accent, children: diffStatsText }))] }), result && status === 'error' && (_jsx(Box, { marginLeft: 4, children: _jsx(Text, { color: CRAY_THEME.error, children: result.slice(0, 200) }) })), result && toolName === 'TodoWrite' && status === 'done' && (_jsx(Box, { marginLeft: 4, flexDirection: "column", children: result.split('\n').map((line, i) => {
                    const isCompleted = line.startsWith('[OK]');
                    const isInProgress = line.startsWith('[>]');
                    return (_jsx(Box, { children: _jsx(Text, { color: isCompleted ? CRAY_THEME.success
                                : isInProgress ? CRAY_THEME.primary
                                    : CRAY_THEME.dimmed, children: line }) }, i));
                }) }))] }));
});
// ─── Tool Label Helper ──────────────────────────────────────────
function getToolLabel(name, input) {
    switch (name) {
        case 'read':
        case 'view':
        case 'cat': {
            const fp = String(input.file_path ?? '');
            const offset = input.offset;
            const limit = input.limit;
            let lineInfo = '';
            if (offset != null) {
                lineInfo = limit != null ? `  L${offset}-${Number(offset) + Number(limit)}` : `  L${offset}+`;
            }
            return (fp || 'file') + lineInfo;
        }
        case 'write':
        case 'create': {
            const fp = String(input.file_path ?? '');
            return fp || 'file';
        }
        case 'edit':
        case 'modify':
        case 'replace': {
            const fp = String(input.file_path ?? '');
            const old = String(input.old_string ?? '').replace(/\n/g, '↵').slice(0, 60);
            return `${fp || 'file'} — "${old}"`;
        }
        case 'bash':
        case 'shell':
        case 'exec': {
            let cmd = String(input.command ?? '').replace(/\n/g, '; ');
            cmd = cmd.replace(/^powershell\s+-Command\s+"/, '').replace(/"$/, '');
            cmd = cmd.replace(/^cmd\s+\/c\s+/, '');
            // Strip auto-injected cd prefix for cleanliness
            cmd = cmd.replace(/^cd\s+"[^"]*"\s*&&\s*/, '');
            cmd = cmd.replace(/^cd\s+'[^']*'\s*&&\s*/, '');
            return cmd.slice(0, 40) + (cmd.length > 40 ? '…' : '');
        }
        case 'glob':
        case 'ls':
        case 'find': {
            return String(input.pattern ?? '');
        }
        case 'grep':
        case 'search':
        case 'rg': {
            return `"${String(input.pattern ?? '').slice(0, 60)}"`;
        }
        case 'web_fetch':
        case 'fetch': {
            return String(input.url ?? '').slice(0, 60);
        }
        case 'web_search':
        case 'search_web': {
            return `"${String(input.query ?? '').slice(0, 50)}"`;
        }
        case 'agent':
        case 'task': {
            const desc = String(input.description ?? '');
            return desc.length > 50 ? desc.slice(0, 47) + '...' : desc;
        }
        case 'TodoWrite':
        case 'todo_write':
        case 'todos': {
            const c = input.todos?.length ?? 0;
            return `${c} items`;
        }
        case 'ask_user':
        case 'ask': {
            const qs = input.questions?.length ?? 0;
            return `${qs} questions`;
        }
        default:
            return JSON.stringify(input).slice(0, 60);
    }
}
// ─── User-Facing Tool Name ──────────────────────────────────────
function getToolFacingName(name) {
    switch (name) {
        case 'read':
        case 'view':
        case 'cat':
            return 'Read';
        case 'write':
        case 'create':
            return 'Write';
        case 'edit':
        case 'modify':
        case 'replace':
            return 'Edit';
        case 'bash':
        case 'shell':
        case 'exec':
            return 'Bash';
        case 'glob':
        case 'ls':
        case 'find':
            return 'Glob';
        case 'grep':
        case 'search':
        case 'rg':
            return 'Grep';
        case 'web_fetch':
        case 'fetch':
            return 'Fetch';
        case 'web_search':
        case 'search_web':
            return 'Search';
        case 'agent':
        case 'task':
            return 'Agent';
        case 'TodoWrite':
        case 'todo_write':
            return 'TodoWrite';
        case 'ask_user':
        case 'ask':
            return 'Ask';
        case 'notebook_read':
            return 'NbRead';
        case 'notebook_edit':
            return 'NbEdit';
        default:
            return name;
    }
}
/**
 * Increment the global spinner frame counter.
 * Called by the REPL on each render tick to animate running tools.
 */
export function tickSpinner() {
    globalFrame++;
}
//# sourceMappingURL=ToolCallBlock.js.map