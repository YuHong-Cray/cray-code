/**
 * NotebookReadTool — Jupyter notebook (.ipynb) reader for Cray Code.
 * Displays cells with their outputs (code, text, visualizations).
 * Matches Claude Code's NotebookRead capabilities.
 */
import { z } from 'zod';
import { readFile } from 'fs/promises';
import { existsSync, statSync } from 'fs';
import * as path from 'path';
import { buildTool } from '../Tool.js';
export const NOTEBOOK_READ_TOOL_NAME = 'notebook_read';
const inputSchema = z.object({
    file_path: z.string().describe('The absolute path to the .ipynb notebook file to read'),
    pages: z.string().optional().describe('Cell range to read (e.g., "1-5", "3", "10-20"). 1-indexed.'),
});
function parsePageRange(pages, maxCells) {
    if (pages.includes('-')) {
        const [a, b] = pages.split('-').map(Number);
        return { start: Math.max(1, a) - 1, end: Math.min(maxCells, b) };
    }
    const n = Number(pages);
    return { start: n - 1, end: n };
}
function formatCellSource(source) {
    return Array.isArray(source) ? source.join('') : source;
}
function formatOutput(output) {
    const lines = [];
    lines.push(`  [${output.output_type}]`);
    if (output.name)
        lines.push(`  name: ${output.name}`);
    if (output.text) {
        const text = Array.isArray(output.text) ? output.text.join('') : output.text;
        for (const l of String(text).split('\n')) {
            lines.push(`  ${l}`);
        }
    }
    if (output.data) {
        for (const [mime, rawVal] of Object.entries(output.data)) {
            const val = Array.isArray(rawVal) ? rawVal.join('') : String(rawVal);
            if (mime.startsWith('image/')) {
                lines.push(`  [${mime}: ${Math.ceil(val.length * 0.75)} bytes]`);
            }
            else if (val.length < 5000) {
                lines.push(`  [${mime}]:`);
                for (const l of val.split('\n').slice(0, 40)) {
                    lines.push(`    ${l}`);
                }
            }
            else {
                lines.push(`  [${mime}: ${val.length} chars]`);
            }
        }
    }
    return lines.join('\n');
}
export const NotebookReadTool = buildTool({
    name: NOTEBOOK_READ_TOOL_NAME,
    aliases: ['nb_read', 'read_notebook'],
    searchHint: 'jupyter notebook ipynb read cells',
    inputSchema,
    async description(input) {
        return `Reads notebook: ${path.basename(input.file_path)}`;
    },
    userFacingName() {
        return 'NotebookRead';
    },
    isReadOnly() {
        return true;
    },
    isConcurrencySafe() {
        return true;
    },
    async checkPermissions(_input, _context) {
        return { behavior: 'passthrough' };
    },
    async call(input, context) {
        if (!input.file_path) {
            return {
                data: '',
                content: 'Error: file_path is required. Provide the absolute path to the .ipynb file.',
                isError: true,
                title: 'NotebookRead Error',
            };
        }
        const filePath = path.resolve(input.file_path);
        try {
            if (!existsSync(filePath)) {
                return {
                    data: '',
                    content: `Notebook not found: ${filePath}`,
                    isError: true,
                    title: `NotebookRead: ${path.basename(filePath)}`,
                };
            }
            const stats = statSync(filePath);
            if (stats.size > 50 * 1024 * 1024) {
                return {
                    data: '',
                    content: `Notebook too large (${(stats.size / 1024 / 1024).toFixed(1)}MB). Max 50MB.`,
                    isError: true,
                    title: `NotebookRead: ${path.basename(filePath)} (too large)`,
                };
            }
            const raw = await readFile(filePath, 'utf-8');
            const nb = JSON.parse(raw);
            if (!nb.cells || !Array.isArray(nb.cells)) {
                return {
                    data: '',
                    content: `Invalid notebook format in ${path.basename(filePath)}`,
                    isError: true,
                    title: `NotebookRead: ${path.basename(filePath)} (invalid)`,
                };
            }
            const totalCells = nb.cells.length;
            let startIdx = 0;
            let endIdx = totalCells;
            if (input.pages) {
                const range = parsePageRange(input.pages, totalCells);
                startIdx = range.start;
                endIdx = range.end;
            }
            // Limit: max 100 cells per read
            endIdx = Math.min(endIdx, startIdx + 100);
            const parts = [];
            parts.push(`Notebook: ${path.basename(filePath)}`);
            parts.push(`Format: nbformat v${nb.nbformat}.${nb.nbformat_minor}`);
            parts.push(`Total cells: ${totalCells}`);
            if (input.pages)
                parts.push(`Showing cells: ${startIdx + 1}-${endIdx}`);
            parts.push('');
            let charCount = 0;
            const MAX_OUTPUT = 80_000;
            for (let i = startIdx; i < endIdx; i++) {
                const cell = nb.cells[i];
                const cellNum = i + 1;
                const source = formatCellSource(cell.source);
                const execCount = cell.execution_count;
                const execLabel = execCount != null ? ` [${execCount}]` : '';
                if (cell.cell_type === 'markdown') {
                    parts.push(`[${cellNum}] Markdown:${execLabel}`);
                    for (const l of source.split('\n').slice(0, 30)) {
                        parts.push(`  ${l}`);
                    }
                }
                else if (cell.cell_type === 'code') {
                    parts.push(`[${cellNum}] Code:${execLabel}`);
                    for (const l of source.split('\n').slice(0, 50)) {
                        parts.push(`  ${l}`);
                    }
                    if (cell.outputs && cell.outputs.length > 0) {
                        parts.push(`  --- outputs (${cell.outputs.length}) ---`);
                        for (const out of cell.outputs.slice(0, 5)) {
                            parts.push(formatOutput(out));
                        }
                        if (cell.outputs.length > 5) {
                            parts.push(`  ... ${cell.outputs.length - 5} more outputs`);
                        }
                    }
                }
                else {
                    parts.push(`[${cellNum}] Raw:`);
                    for (const l of source.split('\n').slice(0, 20)) {
                        parts.push(`  ${l}`);
                    }
                }
                parts.push('');
                // Truncation check
                const current = parts.join('\n').length;
                if (current > MAX_OUTPUT) {
                    parts.push(`... [truncated at ${MAX_OUTPUT / 1000}KB, ${endIdx - i - 1} cells remaining]`);
                    break;
                }
            }
            if (endIdx < totalCells) {
                parts.push(`... [${totalCells - endIdx} more cells available, use pages="${endIdx + 1}-${Math.min(endIdx + 100, totalCells)}" to continue]`);
            }
            const result = parts.join('\n');
            return {
                data: result,
                content: result,
                truncated: endIdx < totalCells || result.length >= MAX_OUTPUT,
                title: `NotebookRead: ${path.basename(filePath)} (cells ${startIdx + 1}-${endIdx} of ${totalCells})`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Error reading notebook ${filePath}: ${err.message}`,
                isError: true,
                title: `NotebookRead Error: ${path.basename(filePath)}`,
            };
        }
    },
    renderToolUseMessage(input) {
        return `Reading notebook ${path.basename(input.file_path)}...`;
    },
});
//# sourceMappingURL=NotebookReadTool.js.map