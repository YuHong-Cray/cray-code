/**
 * ReadTool — File reading tool for Cray Code.
 * Supports text files, PDFs, images, and notebooks.
 */
import { z } from 'zod';
import { readFile } from 'fs/promises';
import { statSync, existsSync } from 'fs';
import * as path from 'path';
import { buildTool } from '../Tool.js';
import { getFileCache, setFileCache } from '../services/fileCache.js';
export const READ_TOOL_NAME = 'read';
const inputSchema = z.object({
    file_path: z.string().describe('The absolute path to the file to read'),
    offset: z.number().optional().describe('Line number to start reading from'),
    limit: z.number().optional().describe('Number of lines to read'),
});
const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_LINES = 2000;
const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp',
    '.pdf', '.zip', '.tar', '.gz', '.exe', '.dll', '.so', '.dylib',
    '.mp3', '.mp4', '.avi', '.mov', '.woff', '.woff2', '.ttf', '.eot',
    '.db', '.sqlite', '.sqlite3',
]);
export const ReadTool = buildTool({
    name: READ_TOOL_NAME,
    aliases: ['cat', 'view'],
    searchHint: 'file reading PDF image text',
    inputSchema,
    async description(input) {
        const basename = path.basename(input.file_path);
        return `Reads file: ${basename}`;
    },
    userFacingName() {
        return 'Read';
    },
    isReadOnly() {
        return true;
    },
    isConcurrencySafe() {
        return true; // Reads are safe to parallelize
    },
    async checkPermissions(_input, _context) {
        return { behavior: 'passthrough' };
    },
    async call(input, context) {
        if (!input.file_path) {
            return {
                data: '',
                content: 'Error: file_path is required. Please provide the absolute path to the file you want to read.',
                isError: true,
                title: 'Read Error',
            };
        }
        const filePath = path.resolve(input.file_path);
        try {
            if (!existsSync(filePath)) {
                return {
                    data: '',
                    content: `File not found: ${filePath}`,
                    isError: true,
                    title: `Read: ${path.basename(filePath)}`,
                };
            }
            const stats = statSync(filePath);
            if (stats.isDirectory()) {
                return {
                    data: '',
                    content: `${filePath} is a directory, not a file. Use Bash with ls to list it.`,
                    isError: true,
                    title: `Read: ${path.basename(filePath)} (directory)`,
                };
            }
            if (stats.size > MAX_FILE_SIZE) {
                return {
                    data: '',
                    content: `File too large (${(stats.size / 1024 / 1024).toFixed(1)}MB). Max is 5MB. Use Bash with head/tail.`,
                    isError: true,
                    title: `Read: ${path.basename(filePath)} (too large)`,
                };
            }
            const ext = path.extname(filePath).toLowerCase();
            // Handle binary files (images)
            if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)) {
                const buffer = await readFile(filePath);
                const base64 = buffer.toString('base64');
                const mime = ext === '.jpg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
                return {
                    data: `[Image: ${path.basename(filePath)}, ${mime}, ${(stats.size / 1024).toFixed(1)}KB]`,
                    content: `[Image file at ${filePath}: ${(stats.size / 1024).toFixed(1)}KB, type: ${mime}]`,
                    title: `Read Image: ${path.basename(filePath)}`,
                };
            }
            // Handle PDFs (just read as binary and report metadata)
            if (ext === '.pdf') {
                return {
                    data: '',
                    content: `[PDF file at ${filePath}: ${(stats.size / 1024).toFixed(1)}KB]\nUse a PDF tool to extract text content.`,
                    title: `Read PDF: ${path.basename(filePath)}`,
                };
            }
            // Handle Jupyter notebooks (.ipynb) — display cells with outputs
            if (ext === '.ipynb') {
                try {
                    const raw = await readFile(filePath, 'utf-8');
                    const nb = JSON.parse(raw);
                    if (nb.cells && Array.isArray(nb.cells)) {
                        const lines = [];
                        lines.push(`Notebook: ${path.basename(filePath)}`);
                        lines.push(`Cells: ${nb.cells.length} | Format: v${nb.nbformat}.${nb.nbformat_minor}`);
                        lines.push('');
                        const startIdx = input.offset ?? 0;
                        const limit = input.limit ?? 50;
                        const endIdx = Math.min(startIdx + limit, nb.cells.length);
                        for (let i = startIdx; i < endIdx; i++) {
                            const cell = nb.cells[i];
                            const cellNum = i + 1;
                            const src = Array.isArray(cell.source) ? cell.source.join('') : cell.source;
                            const exec = cell.execution_count != null ? ` [${cell.execution_count}]` : '';
                            if (cell.cell_type === 'markdown') {
                                lines.push(`[${cellNum}] Markdown:${exec}`);
                                for (const l of src.split('\n').slice(0, 20))
                                    lines.push(`  ${l}`);
                            }
                            else if (cell.cell_type === 'code') {
                                lines.push(`[${cellNum}] Code:${exec}`);
                                for (const l of src.split('\n').slice(0, 30))
                                    lines.push(`  ${l}`);
                                if (cell.outputs?.length) {
                                    lines.push(`  → ${cell.outputs.length} output(s)`);
                                }
                            }
                            else {
                                lines.push(`[${cellNum}] ${cell.cell_type || 'unknown'}:`);
                                for (const l of src.split('\n').slice(0, 10))
                                    lines.push(`  ${l}`);
                            }
                            lines.push('');
                        }
                        const truncated = endIdx < nb.cells.length;
                        if (truncated) {
                            lines.push(`... [${nb.cells.length - endIdx} more cells, use offset=${endIdx} or pages to continue]`);
                        }
                        const result = lines.join('\n');
                        return {
                            data: result,
                            content: result,
                            truncated,
                            title: `Read: ${path.basename(filePath)} (cells ${startIdx + 1}-${endIdx} of ${nb.cells.length})`,
                        };
                    }
                }
                catch {
                    return {
                        data: '',
                        content: `[Notebook file: ${path.basename(filePath)}, could not parse — use NotebookRead tool]`,
                        title: `Read: ${path.basename(filePath)}`,
                    };
                }
            }
            // Handle binary files
            if (BINARY_EXTENSIONS.has(ext)) {
                return {
                    data: '',
                    content: `[Binary file: ${path.basename(filePath)}, ${(stats.size / 1024).toFixed(1)}KB, type: ${ext}]`,
                    title: `Read Binary: ${path.basename(filePath)}`,
                };
            }
            // Read text file (with cache)
            const mtimeMs = stats.mtimeMs;
            let content = getFileCache(filePath, mtimeMs);
            if (content === null) {
                content = await readFile(filePath, 'utf-8');
                setFileCache(filePath, content, mtimeMs);
            }
            const lines = content.split('\n');
            const startLine = (input.offset ?? 0);
            const endLine = input.limit ? startLine + input.limit : Math.min(startLine + MAX_LINES, lines.length);
            const selectedLines = lines.slice(startLine, endLine);
            let result = selectedLines
                .map((line, i) => `${String(startLine + i + 1).padStart(6, ' ')}\t${line}`)
                .join('\n');
            const truncated = endLine < lines.length;
            if (truncated) {
                result += `\n... [${lines.length - endLine} more lines, use offset=${endLine} to continue]`;
            }
            // Auto-truncate large output
            if (result.length > 100_000) {
                result = result.slice(0, 100_000) + '\n... [output truncated at 100KB]';
            }
            return {
                data: result,
                content: result,
                truncated: truncated || result.length >= 100_000,
                title: `Read: ${path.basename(filePath)} (lines ${startLine + 1}-${endLine} of ${lines.length})`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Error reading ${filePath}: ${err.message}`,
                isError: true,
                title: `Read Error: ${path.basename(filePath)}`,
            };
        }
    },
    renderToolUseMessage(input) {
        return `Reading ${path.basename(input.file_path)}...`;
    },
    renderToolResultMessage(result) {
        if (result.isError)
            return `Read failed: ${result.content?.slice(0, 200)}`;
        return result.content ?? '';
    },
    isSearchOrReadCommand(_input) {
        return { isSearch: false, isRead: true };
    },
    async prompt() {
        return [
            '- ReadTool: Reads a file from the local filesystem. Supports text files, images (PNG/JPG/GIF/WebP),',
            '  PDFs, and Jupyter notebooks (.ipynb). Use `offset` and `limit` for large files (default 2000 lines).',
            '  ALWAYS read a file before editing it. Read images to inspect them visually.',
        ].join('\n');
    },
});
//# sourceMappingURL=ReadTool.js.map