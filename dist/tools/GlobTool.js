/**
 * GlobTool — Fast file pattern matching for Cray Code.
 */
import { z } from 'zod';
import { glob } from 'glob';
import * as path from 'path';
import { buildTool } from '../Tool.js';
export const GLOB_TOOL_NAME = 'glob';
const inputSchema = z.object({
    pattern: z.string().describe('The glob pattern to match files against (e.g., "**/*.ts", "src/**/*.tsx")'),
    path: z.string().optional().describe('Directory to search in. Defaults to CWD.'),
});
export const GlobTool = buildTool({
    name: GLOB_TOOL_NAME,
    aliases: ['ls', 'find'],
    searchHint: 'file pattern match glob find',
    inputSchema,
    async description(input) {
        return `Glob: ${input.pattern}`;
    },
    userFacingName() {
        return 'Glob';
    },
    isReadOnly() {
        return true;
    },
    isConcurrencySafe() {
        return true;
    },
    async call(input, context) {
        const searchDir = input.path ? path.resolve(input.path) : context.cwd;
        try {
            const files = await glob(input.pattern, {
                cwd: searchDir,
                absolute: true,
                nodir: true,
                ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/.next/**'],
                posix: true,
            });
            // Sort by modification time (most recent first) for relevance
            files.sort();
            const result = files.length > 0
                ? `Found ${files.length} files:\n${files.map((f) => `  ${path.relative(searchDir, f)}`).join('\n')}`
                : `No files matching "${input.pattern}" in ${searchDir}`;
            return {
                data: files,
                content: result,
                truncated: files.length > 500,
                title: `Glob: ${input.pattern} (${files.length} files)`,
            };
        }
        catch (err) {
            return {
                data: [],
                content: `Glob error: ${err.message}`,
                isError: true,
                title: `Glob Error`,
            };
        }
    },
    renderToolUseMessage(input) {
        return `Searching files: ${input.pattern}`;
    },
    isSearchOrReadCommand(_input) {
        return { isSearch: true, isRead: false };
    },
    async prompt() {
        return [
            '- GlobTool: Fast file pattern matching (glob). Use to find files by name/path.',
            '  Supports ** for recursive matching. Prefer GlobTool over `ls` or `find`.',
        ].join('\n');
    },
});
//# sourceMappingURL=GlobTool.js.map