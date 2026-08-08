/**
 * GrepTool — Full-text regex content search for Cray Code.
 *
 * Uses ripgrep (rg) when available — supports context lines, file type filtering,
 * multiline mode, case-insensitive search, cursor-based pagination.
 * Falls back to Node.js readline-based search when ripgrep is not installed.
 *
 * Claude Code pattern: tools/GrepTool/GrepTool.ts
 */
import { z } from 'zod';
import * as path from 'path';
import { buildTool } from '../Tool.js';
import { grepSearch } from '../utils/ripgrep.js';
export const GREP_TOOL_NAME = 'grep';
const inputSchema = z.object({
    pattern: z.string().describe('The regex pattern to search for in file contents'),
    path: z.string().optional().describe('File or directory to search in (rg PATH). Defaults to CWD.'),
    glob: z.string().optional().describe('Glob pattern to filter files (e.g. "*.js", "*.{ts,tsx}"). Maps to rg --glob'),
    type: z.string().optional().describe('File type to search (rg --type). Common: js, py, rust, go, java, ts, tsx'),
    output_mode: z
        .enum(['content', 'files_with_matches', 'count'])
        .optional()
        .default('files_with_matches')
        .describe('"content" = matching lines, "files_with_matches" = file paths only, "count" = match counts'),
    before_context: z.number().optional().describe('Lines to show before each match (rg -B). Content mode only.'),
    after_context: z.number().optional().describe('Lines to show after each match (rg -A). Content mode only.'),
    context: z.number().optional().describe('Lines to show before and after each match (rg -C). Content mode only.'),
    ignore_case: z.boolean().optional().default(false).describe('Case insensitive search (rg -i)'),
    head_limit: z.number().optional().default(250).describe('Limit output to first N results (0 for unlimited)'),
    offset: z.number().optional().default(0).describe('Skip first N results'),
    multiline: z.boolean().optional().default(false).describe('Enable multiline mode where . matches newlines'),
});
const IGNORE_DIRS = ['node_modules', '.git', 'dist', '.next', '__pycache__', '.venv', 'vendor'];
const MAX_FILES = 500;
export const GrepTool = buildTool({
    name: GREP_TOOL_NAME,
    aliases: ['search', 'rg'],
    searchHint: 'search regex content grep find-in-files',
    inputSchema,
    async description(input) {
        return `Search: /${input.pattern}/ in ${input.path ?? 'current dir'}`;
    },
    userFacingName() {
        return 'Grep';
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
            const result = await grepSearch({
                pattern: input.pattern,
                cwd: searchDir,
                glob: input.glob,
                type: input.type,
                outputMode: input.output_mode,
                context: input.context,
                beforeContext: input.before_context,
                afterContext: input.after_context,
                caseInsensitive: input.ignore_case,
                multiline: input.multiline,
                headLimit: input.head_limit,
                offset: input.offset,
                maxColumns: 500,
            });
            if (input.output_mode === 'count') {
                const output = `Found ${result.numMatches} matches in ${result.files.length} files`;
                return { data: output, content: output, title: `Grep: /${input.pattern}/` };
            }
            if (result.numMatches === 0) {
                return {
                    data: '',
                    content: `No matches for /${input.pattern}/`,
                    title: `Grep: /${input.pattern}/ (0 matches)`,
                };
            }
            if (input.output_mode === 'files_with_matches') {
                const fileList = result.files.slice(0, 100);
                let output = fileList.length > 0
                    ? `Found in ${fileList.length} file${fileList.length > 1 ? 's' : ''}:\n${fileList.map((f) => `  ${f}`).join('\n')}`
                    : 'No matches';
                if (result.files.length > 100)
                    output += `\n...and ${result.files.length - 100} more files`;
                return { data: output, content: output, title: `Grep: /${input.pattern}/ (${result.files.length} files)` };
            }
            // Content mode
            const maxResults = input.head_limit ?? 250;
            const matches = result.matches.slice(0, maxResults);
            let output = '';
            let currentFile = '';
            for (const m of matches) {
                if (m.file !== currentFile) {
                    currentFile = m.file;
                    output += `\n${m.file}:\n`;
                }
                output += `  ${String(m.line).padStart(4)}: ${m.content.slice(0, 200)}\n`;
            }
            const total = matches.length;
            const truncated = total >= maxResults;
            if (truncated || result.appliedLimit) {
                output += `\n${total} results shown (max_results reached)`;
            }
            else {
                output += `\n${total} results`;
            }
            return {
                data: output,
                content: output,
                truncated: !!truncated,
                title: `Grep: /${input.pattern}/ (${total} results)`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Grep error: ${err.message}`,
                isError: true,
                title: 'Grep Error',
            };
        }
    },
    isSearchOrReadCommand(_input) {
        return { isSearch: true, isRead: false };
    },
    async prompt() {
        return [
            '- GrepTool: Content search built on ripgrep. Use full regex syntax.',
            '  Supports file type filtering (--type), context lines (-A/-B/-C), multiline mode.',
            '  Prefer GrepTool over bash grep/rg for structured output and token efficiency.',
        ].join('\n');
    },
});
//# sourceMappingURL=GrepTool.js.map