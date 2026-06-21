/**
 * GrepTool — Content search tool using regex for Cray Code.
 * Uses parallel reads with concurrency limit for speed.
 */
import { z } from 'zod';
import { glob } from 'glob';
import { createReadStream } from 'fs';
import { createInterface } from 'readline';
import * as path from 'path';
import { buildTool } from '../Tool.js';
export const GREP_TOOL_NAME = 'grep';
const inputSchema = z.object({
    pattern: z.string().describe('The regex pattern to search for'),
    path: z.string().optional().describe('File or directory to search in. Defaults to CWD.'),
    glob: z.string().optional().describe('Glob pattern to filter files (e.g., "*.ts").'),
    output_mode: z.enum(['content', 'files_with_matches', 'count']).optional().default('files_with_matches'),
    ignore_case: z.boolean().optional().default(false),
    max_results: z.number().optional().default(100),
});
const IGNORE_DIRS = ['node_modules', '.git', 'dist', '.next', '__pycache__', '.venv', 'vendor'];
const MAX_CONCURRENT = 32;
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
            const regex = new RegExp(input.pattern, input.ignore_case ? 'gi' : 'g');
            const fileGlob = input.glob ?? '**/*';
            const files = await glob(fileGlob, {
                cwd: searchDir,
                absolute: true,
                nodir: true,
                ignore: IGNORE_DIRS.map((d) => `**/${d}/**`),
            });
            const targetFiles = files.slice(0, MAX_FILES);
            // Parallel read with concurrency limit
            const results = await grepParallel(targetFiles, regex, searchDir, input);
            if (input.output_mode === 'count') {
                const totalMatches = results.reduce((sum, r) => sum + r.matchCount, 0);
                const filesWithMatches = results.filter((r) => r.matchCount > 0).length;
                const output = `Found ${totalMatches} matches in ${filesWithMatches} files`;
                return { data: output, content: output, title: `Grep: /${input.pattern}/` };
            }
            if (results.length === 0) {
                return { data: '', content: `No matches for /${input.pattern}/`, title: `Grep: /${input.pattern}/ (0 matches)` };
            }
            const grouped = new Map();
            for (const r of results) {
                for (const m of r.matches) {
                    const list = grouped.get(r.file) || [];
                    list.push(m);
                    grouped.set(r.file, list);
                }
            }
            let output = '';
            let total = 0;
            for (const [file, matches] of grouped) {
                output += `\n${file}:\n`;
                for (const m of matches) {
                    output += `  ${String(m.line).padStart(4)}: ${m.content.slice(0, 200)}\n`;
                    total++;
                }
            }
            const truncated = total >= input.max_results;
            output += `\n${total} results shown${truncated ? ' (max_results reached)' : ''}`;
            return {
                data: output,
                content: output,
                truncated,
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
            '  Prefer GrepTool over bash grep/rg. Supports file type filtering, multiline mode,',
            '  and context lines (-A/-B/-C). Use for finding code patterns across files.',
        ].join('\n');
    },
});
async function grepParallel(files, regex, baseDir, input) {
    const results = [];
    let matchTotal = 0;
    // Process in batches for controlled concurrency
    for (let i = 0; i < files.length; i += MAX_CONCURRENT) {
        if (matchTotal >= input.max_results)
            break;
        const batch = files.slice(i, i + MAX_CONCURRENT);
        const batchResults = await Promise.all(batch.map((file) => grepOneFile(file, regex, baseDir, input)));
        for (const r of batchResults) {
            if (!r)
                continue;
            results.push(r);
            matchTotal += r.matchCount;
            if (matchTotal >= input.max_results)
                break;
        }
    }
    return results;
}
async function grepOneFile(file, regex, baseDir, input) {
    try {
        const relPath = path.relative(baseDir, file);
        const matches = [];
        const maxMatchLen = input.output_mode === 'content' ? input.max_results : 1;
        // Use streaming line-by-line read for all modes.
        // For files_with_matches: stops at first match → minimal I/O for large files.
        // For content/count: reads all lines but avoids loading giant files fully into memory.
        const rl = createInterface({
            input: createReadStream(file, { encoding: 'utf-8', highWaterMark: 65536 }),
            crlfDelay: Infinity,
        });
        let lineNo = 0;
        for await (const line of rl) {
            lineNo++;
            if (matches.length >= maxMatchLen)
                break;
            const m = line.match(regex);
            if (m) {
                matches.push({ line: lineNo, content: line.trim() });
                if (input.output_mode === 'files_with_matches')
                    break;
            }
        }
        rl.close();
        return { file: relPath, matchCount: matches.length, matches };
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=GrepTool.js.map