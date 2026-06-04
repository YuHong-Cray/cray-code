import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Text, Box } from 'ink';
import Spinner from 'ink-spinner';
export const ToolCallBlock = ({ toolName, input, status, result, progress }) => {
    const label = getToolLabel(toolName, input);
    return (_jsxs(Box, { flexDirection: "column", marginLeft: 2, children: [_jsxs(Box, { children: [status === 'running' && _jsx(Spinner, { type: "dots" }), status === 'pending' && _jsx(Text, { color: "#636E72", children: "  \u23F3 " }), status === 'done' && _jsx(Text, { color: "#00B894", children: "  \u2705 " }), status === 'error' && _jsx(Text, { color: "#E17055", children: "  \u274C " }), status === 'cancelled' && _jsx(Text, { color: "#FDCB6E", children: "  \u23F9\uFE0F " }), _jsxs(Text, { color: status === 'error' ? '#E17055' : status === 'cancelled' ? '#FDCB6E' : '#74B9FF', children: [" ", label] })] }), progress && status === 'running' && (_jsx(Box, { marginLeft: 4, children: _jsx(Text, { dimColor: true, children: progress.split('\n').slice(-3).map((l) => l.slice(0, 100)).join('\n') }) })), result && status === 'error' && (_jsx(Box, { marginLeft: 4, children: _jsx(Text, { color: "#E17055", children: result.slice(0, 200) }) }))] }));
};
function getToolLabel(name, input) {
    switch (name) {
        case 'read':
        case 'view':
        case 'cat': {
            const fp = String(input.file_path ?? '');
            const fn = fp.split(/[/\\]/).pop() || fp;
            return `读取 ${fn}`;
        }
        case 'write':
        case 'create': {
            const fp = String(input.file_path ?? '');
            const fn = fp.split(/[/\\]/).pop() || fp;
            return `写入 ${fn}`;
        }
        case 'edit':
        case 'modify':
        case 'replace': {
            const fp = String(input.file_path ?? '');
            const fn = fp.split(/[/\\]/).pop() || fp;
            return `编辑 ${fn}`;
        }
        case 'bash':
        case 'shell':
        case 'exec': {
            const cmd = String(input.command ?? '').slice(0, 60);
            return `$ ${cmd}`;
        }
        case 'glob':
        case 'ls':
        case 'find': {
            const p = String(input.pattern ?? '');
            return `搜索文件: ${p}`;
        }
        case 'grep':
        case 'search':
        case 'rg': {
            const p = String(input.pattern ?? '');
            return `搜索内容: /${p}/`;
        }
        case 'web_fetch':
        case 'fetch':
        case 'curl': {
            const u = String(input.url ?? '');
            return `抓取 ${u.slice(0, 50)}`;
        }
        case 'web_search':
        case 'search_web': {
            const q = String(input.query ?? '');
            return `搜索: "${q.slice(0, 40)}"`;
        }
        case 'agent':
        case 'task': {
            const d = String(input.description ?? '');
            return `生成子Agent: ${d}`;
        }
        case 'skill':
        case 'use_skill': {
            const s = String(input.skill ?? '');
            return `使用技能: ${s}`;
        }
        case 'todo_write':
        case 'todos': {
            const c = input.todos?.length ?? 0;
            return `更新任务列表 (${c} 项)`;
        }
        case 'ask_user':
        case 'ask': {
            const qs = input.questions?.length ?? 0;
            return `询问用户 (${qs} 个问题)`;
        }
        default:
            return `${name}(${JSON.stringify(input).slice(0, 60)})`;
    }
}
//# sourceMappingURL=ToolCallBlock.js.map