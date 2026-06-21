/**
 * EditTool — Precise string-replacement file editing for Cray Code.
 * Uses exact string matching for safe edits, same pattern as Claude Code's FileEditTool.
 */
import { z } from 'zod';
import { readFile, writeFile } from 'fs/promises';
import * as path from 'path';
import { buildTool } from '../Tool.js';
import { invalidateFileCache } from '../services/fileCache.js';
export const EDIT_TOOL_NAME = 'edit';
const inputSchema = z.object({
    file_path: z.string().describe('The absolute path to the file to modify'),
    old_string: z.string().describe('The exact text to replace'),
    new_string: z.string().describe('The replacement text'),
    replace_all: z.boolean().optional().default(false).describe('Replace all occurrences'),
});
export const EditTool = buildTool({
    name: EDIT_TOOL_NAME,
    aliases: ['modify', 'replace'],
    searchHint: 'file edit replace modify text',
    inputSchema,
    async description(input) {
        return `Edits ${path.basename(input.file_path)}: ${input.replace_all ? 'replace all' : 'replace'} "${input.old_string.slice(0, 50)}"`;
    },
    userFacingName() {
        return 'Edit';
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
        return {
            behavior: 'ask',
            message: `Edit ${path.basename(input.file_path)}? Replace "${input.old_string.slice(0, 40)}..."`,
        };
    },
    async call(input, context) {
        if (!input.file_path) {
            return {
                data: '',
                content: 'Error: file_path is required. Provide the absolute path to the file to edit.',
                isError: true,
                title: 'Edit Error',
            };
        }
        const filePath = path.resolve(input.file_path);
        try {
            const original = await readFile(filePath, 'utf-8');
            if (input.replace_all) {
                // Replace all occurrences
                if (!original.includes(input.old_string)) {
                    return {
                        data: '',
                        content: `Text not found in ${path.basename(filePath)}. The old_string must match exactly.`,
                        isError: true,
                        title: `Edit: ${path.basename(filePath)} (not found)`,
                    };
                }
                const parts = original.split(input.old_string);
                const modified = parts.join(input.new_string);
                const count = parts.length - 1;
                await writeFile(filePath, modified, 'utf-8');
                invalidateFileCache(filePath);
                const msg = `Replaced ${count} occurrences in ${path.basename(filePath)}`;
                return { data: msg, content: msg, title: `Edit: ${path.basename(filePath)}` };
            }
            // Single replacement
            const index = original.indexOf(input.old_string);
            if (index === -1) {
                return {
                    data: '',
                    content: `Text not found in ${path.basename(filePath)}. The old_string must match exactly, including whitespace.`,
                    isError: true,
                    title: `Edit: ${path.basename(filePath)} (not found)`,
                };
            }
            // Verify uniqueness
            const secondIndex = original.indexOf(input.old_string, index + 1);
            if (secondIndex !== -1) {
                return {
                    data: '',
                    content: `Found multiple matches in ${path.basename(filePath)}. Use replace_all: true or make old_string more specific.\nMatch 1 at offset ${index}\nMatch 2 at offset ${secondIndex}`,
                    isError: true,
                    title: `Edit: ${path.basename(filePath)} (ambiguous)`,
                };
            }
            const modified = original.slice(0, index) + input.new_string + original.slice(index + input.old_string.length);
            await writeFile(filePath, modified, 'utf-8');
            invalidateFileCache(filePath);
            const msg = `Edited ${path.basename(filePath)} (1 replacement)`;
            return { data: msg, content: msg, title: `Edit: ${path.basename(filePath)}` };
        }
        catch (err) {
            return {
                data: '',
                content: `Failed to edit ${filePath}: ${err.message}`,
                isError: true,
                title: `Edit Error: ${path.basename(filePath)}`,
            };
        }
    },
    renderToolUseMessage(input) {
        const op = input.replace_all ? 'Replace all' : 'Replace';
        return `${op} in ${path.basename(input.file_path)}: "${input.old_string.slice(0, 40)}..."`;
    },
    async prompt() {
        return [
            '- EditTool: Performs exact string replacement in a file. Use for surgical/precise changes.',
            '  `old_string` must match the file exactly (including whitespace). Use `replace_all: true`',
            '  to replace all occurrences. Read the file first to get the exact string to match.',
            '  The edit fails if old_string is not unique (unless replace_all is used).',
        ].join('\n');
    },
});
//# sourceMappingURL=EditTool.js.map