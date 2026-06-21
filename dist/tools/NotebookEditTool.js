/**
 * NotebookEditTool — Jupyter notebook (.ipynb) cell editor for Cray Code.
 * Supports replace, insert, and delete operations on individual cells.
 * Matches Claude Code's NotebookEdit capabilities.
 */
import { z } from 'zod';
import { readFile, writeFile } from 'fs/promises';
import { existsSync, mkdirSync } from 'fs';
import * as path from 'path';
import { buildTool } from '../Tool.js';
import { invalidateFileCache } from '../services/fileCache.js';
export const NOTEBOOK_EDIT_TOOL_NAME = 'notebook_edit';
const inputSchema = z.object({
    notebook_path: z.string().describe('The absolute path to the Jupyter notebook file'),
    cell_id: z.string().optional().describe('The ID of the cell to edit. When inserting, the new cell is inserted after this cell, or at the beginning if not specified.'),
    new_source: z.string().describe('The new source for the cell'),
    cell_type: z.enum(['code', 'markdown']).optional().describe('The type of the cell. Defaults to current cell type. Required for insert.'),
    edit_mode: z.enum(['replace', 'insert', 'delete']).optional().default('replace'),
});
function generateCellId() {
    return `cell-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
export const NotebookEditTool = buildTool({
    name: NOTEBOOK_EDIT_TOOL_NAME,
    aliases: ['nb_edit', 'edit_notebook'],
    searchHint: 'jupyter notebook ipynb edit cell modify',
    inputSchema,
    async description(input) {
        const op = input.edit_mode === 'delete' ? 'Delete' : input.edit_mode === 'insert' ? 'Insert' : 'Edit';
        return `${op} cell in ${path.basename(input.notebook_path)}`;
    },
    userFacingName() {
        return 'NotebookEdit';
    },
    isReadOnly() {
        return false;
    },
    isConcurrencySafe() {
        return false;
    },
    async checkPermissions(input, context) {
        const mode = (context?.permissionContext?.mode ?? context?.mode) ?? 'default';
        if (mode === 'bypass' || mode === 'acceptEdits')
            return { behavior: 'allow' };
        const op = input.edit_mode === 'delete' ? 'Delete cell from' : input.edit_mode === 'insert' ? 'Insert cell into' : 'Edit cell in';
        return {
            behavior: 'ask',
            message: `${op} ${path.basename(input.notebook_path)}?`,
        };
    },
    async call(input, context) {
        if (!input.notebook_path) {
            return {
                data: '',
                content: 'Error: notebook_path is required. Provide the absolute path to the .ipynb file.',
                isError: true,
                title: 'NotebookEdit Error',
            };
        }
        const notebookPath = path.resolve(input.notebook_path);
        try {
            if (!existsSync(notebookPath)) {
                if (input.edit_mode === 'insert') {
                    // Create a new empty notebook
                    const newNb = {
                        cells: [],
                        metadata: {},
                        nbformat: 4,
                        nbformat_minor: 5,
                    };
                    const dir = path.dirname(notebookPath);
                    if (!existsSync(dir))
                        mkdirSync(dir, { recursive: true });
                    await writeFile(notebookPath, JSON.stringify(newNb, null, 2), 'utf-8');
                    invalidateFileCache(notebookPath);
                    return {
                        data: `Created new notebook: ${path.basename(notebookPath)}`,
                        content: `Created new notebook: ${path.basename(notebookPath)}. Use notebook_edit with edit_mode="insert" to add cells.`,
                        title: `NotebookEdit: ${path.basename(notebookPath)}`,
                    };
                }
                return {
                    data: '',
                    content: `Notebook not found: ${notebookPath}`,
                    isError: true,
                    title: `NotebookEdit: ${path.basename(notebookPath)}`,
                };
            }
            const raw = await readFile(notebookPath, 'utf-8');
            const nb = JSON.parse(raw);
            if (!nb.cells || !Array.isArray(nb.cells)) {
                return {
                    data: '',
                    content: `Invalid notebook format in ${path.basename(notebookPath)}`,
                    isError: true,
                    title: `NotebookEdit: ${path.basename(notebookPath)}`,
                };
            }
            if (input.edit_mode === 'delete') {
                if (!input.cell_id) {
                    return {
                        data: '',
                        content: 'cell_id is required for delete mode.',
                        isError: true,
                        title: 'NotebookEdit Error',
                    };
                }
                const idx = nb.cells.findIndex((c) => c.id === input.cell_id);
                if (idx === -1) {
                    return {
                        data: '',
                        content: `Cell not found: ${input.cell_id}`,
                        isError: true,
                        title: 'NotebookEdit: cell not found',
                    };
                }
                const removed = nb.cells[idx];
                nb.cells.splice(idx, 1);
                await writeFile(notebookPath, JSON.stringify(nb, null, 2), 'utf-8');
                invalidateFileCache(notebookPath);
                const cellLabel = removed.cell_type === 'code'
                    ? `[${removed.execution_count ?? ' '}] ${(removed.source.join('') || '').slice(0, 60)}`
                    : `[markdown] ${(removed.source.join('') || '').slice(0, 60)}`;
                return {
                    data: `Deleted cell ${idx + 1}: ${cellLabel}`,
                    content: `Deleted cell ${idx + 1} (id: ${input.cell_id}) from ${path.basename(notebookPath)}`,
                    title: `NotebookEdit: deleted cell`,
                };
            }
            if (input.edit_mode === 'insert') {
                const cellType = input.cell_type || 'code';
                const newSource = input.new_source.split('\n').map((l, i, arr) => i < arr.length - 1 ? l + '\n' : l);
                const newCell = {
                    cell_type: cellType,
                    source: newSource.length === 0 ? [''] : newSource,
                    id: generateCellId(),
                    execution_count: null,
                };
                if (cellType === 'code') {
                    newCell.outputs = [];
                }
                if (input.cell_id) {
                    const idx = nb.cells.findIndex((c) => c.id === input.cell_id);
                    if (idx === -1) {
                        return {
                            data: '',
                            content: `Cell not found: ${input.cell_id}. Insert at beginning with no cell_id.`,
                            isError: true,
                            title: 'NotebookEdit: cell not found',
                        };
                    }
                    nb.cells.splice(idx + 1, 0, newCell);
                }
                else {
                    nb.cells.unshift(newCell);
                }
                await writeFile(notebookPath, JSON.stringify(nb, null, 2), 'utf-8');
                invalidateFileCache(notebookPath);
                const pos = input.cell_id
                    ? `after cell ${nb.cells.findIndex((c) => c.id === input.cell_id)}`
                    : 'at beginning';
                return {
                    data: `Inserted ${cellType} cell ${pos}`,
                    content: `Inserted new ${cellType} cell (id: ${newCell.id}) ${pos} in ${path.basename(notebookPath)}`,
                    title: `NotebookEdit: inserted ${cellType} cell`,
                };
            }
            // edit_mode === 'replace'
            if (!input.cell_id) {
                return {
                    data: '',
                    content: 'cell_id is required for replace mode.',
                    isError: true,
                    title: 'NotebookEdit Error',
                };
            }
            const cellIdx = nb.cells.findIndex((c) => c.id === input.cell_id);
            if (cellIdx === -1) {
                return {
                    data: '',
                    content: `Cell not found: ${input.cell_id}`,
                    isError: true,
                    title: 'NotebookEdit: cell not found',
                };
            }
            const oldCell = nb.cells[cellIdx];
            const newSource = input.new_source.split('\n').map((l, i, arr) => i < arr.length - 1 ? l + '\n' : l);
            nb.cells[cellIdx] = {
                ...oldCell,
                source: newSource.length === 0 ? [''] : newSource,
                cell_type: input.cell_type || oldCell.cell_type,
            };
            // If type changed to/from code, adjust outputs
            if (input.cell_type && input.cell_type !== oldCell.cell_type) {
                if (input.cell_type === 'code' && !nb.cells[cellIdx].outputs) {
                    nb.cells[cellIdx].outputs = [];
                }
                else if (input.cell_type === 'markdown') {
                    delete nb.cells[cellIdx].outputs;
                    delete nb.cells[cellIdx].execution_count;
                }
            }
            await writeFile(notebookPath, JSON.stringify(nb, null, 2), 'utf-8');
            invalidateFileCache(notebookPath);
            const preview = input.new_source.slice(0, 60);
            return {
                data: `Replaced cell ${cellIdx + 1} (id: ${input.cell_id})`,
                content: `Replaced cell ${cellIdx + 1} (id: ${input.cell_id}) in ${path.basename(notebookPath)}: "${preview}"`,
                title: `NotebookEdit: replaced cell`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Failed to edit notebook ${notebookPath}: ${err.message}`,
                isError: true,
                title: `NotebookEdit Error: ${path.basename(notebookPath)}`,
            };
        }
    },
    renderToolUseMessage(input) {
        const op = input.edit_mode === 'delete' ? 'Deleting cell from' : input.edit_mode === 'insert' ? 'Inserting cell into' : 'Editing cell in';
        return `${op} ${path.basename(input.notebook_path)}...`;
    },
});
//# sourceMappingURL=NotebookEditTool.js.map