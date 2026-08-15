/**
 * GlobTool — Fast file pattern matching for Cray Code.
 *
 * Uses ripgrep (`rg --files --glob`) when available for speed.
 * Falls back to the `glob` npm package when ripgrep is not installed.
 *
 * Claude Code pattern: tools/GlobTool/GlobTool.ts
 */

import { z } from 'zod';
import * as path from 'path';
import { buildTool, type ToolUseContext, type ToolResult } from '../Tool.js';
import { globFiles } from '../utils/ripgrep.js';
import { assertWithinWorkspace, workspaceRoots } from '../utils/pathBoundary.js';

export const GLOB_TOOL_NAME = 'glob';

const inputSchema = z.object({
  pattern: z.string().describe('The glob pattern to match files against (e.g., "**/*.ts", "src/**/*.tsx")'),
  path: z.string().optional().describe('Directory to search in. Defaults to CWD.'),
  maxResults: z.number().optional().default(100).describe('Maximum number of results to return'),
});

type Input = z.infer<typeof inputSchema>;

export const GlobTool = buildTool({
  name: GLOB_TOOL_NAME,
  aliases: ['ls', 'find'],
  searchHint: 'file pattern match glob find',
  inputSchema,

  async description(input: Input): Promise<string> {
    return `Glob: ${input.pattern}`;
  },

  userFacingName(): string {
    return 'Glob';
  },

  isReadOnly(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    return true;
  },

  async call(input: Input, context: ToolUseContext): Promise<ToolResult<string[]>> {
    const searchDir = input.path ? path.resolve(input.path) : context.cwd;

    // Workspace boundary: refuse searches outside the working directory.
    try {
      assertWithinWorkspace(searchDir, workspaceRoots(context.cwd, context.permissionContext.workingDirectories));
    } catch (err: any) {
      return { data: [], content: `Glob blocked: ${err.message}`, isError: true, title: 'Glob Error' };
    }

    try {
      const { files, truncated } = await globFiles({
        pattern: input.pattern,
        cwd: searchDir,
        maxResults: input.maxResults ?? 100,
      });

      const result = files.length > 0
        ? `Found ${files.length} files:\n${files.map((f) => `  ${path.relative(searchDir, f).replace(/\\/g, '/')}`).join('\n')}`
        : `No files matching "${input.pattern}" in ${searchDir}`;

      return {
        data: files,
        content: result,
        truncated,
        title: `Glob: ${input.pattern} (${files.length} files)`,
      };
    } catch (err: any) {
      return {
        data: [],
        content: `Glob error: ${err.message}`,
        isError: true,
        title: `Glob Error`,
      };
    }
  },

  renderToolUseMessage(input: Input): string {
    return `Searching files: ${input.pattern}`;
  },

  isSearchOrReadCommand(_input: Input) {
    return { isSearch: true, isRead: false };
  },

  async prompt(): Promise<string> {
    return [
      '- GlobTool: Fast file pattern matching (glob). Use to find files by name/path.',
      '  Supports ** for recursive matching. Uses ripgrep when available for speed.',
      '  Prefer GlobTool over `ls` or `find` for file discovery.',
    ].join('\n');
  },
});
