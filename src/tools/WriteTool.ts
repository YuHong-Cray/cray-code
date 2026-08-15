/**
 * WriteTool — File writing tool for Cray Code.
 */

import { z } from 'zod';
import { writeFile } from 'fs/promises';
import { existsSync, mkdirSync } from 'fs';
import * as path from 'path';
import { buildTool, type ToolDef, type ToolUseContext, type ToolResult } from '../Tool.js';
import type { PermissionResult } from '../types/permission.js';
import { invalidateFileCache } from '../services/fileCache.js';
import { assertWithinWorkspace, workspaceRoots } from '../utils/pathBoundary.js';

export const WRITE_TOOL_NAME = 'write';

const inputSchema = z.object({
  file_path: z.string().describe('The absolute path to write to'),
  paths: z.array(z.string()).optional().describe('Alias for file_path[0] (Claude Code compatibility)'),
  content: z.string().describe('The content to write'),
}).transform((data) => {
  // Support paths[0] as alternative to file_path (Claude Code convention)
  if (!data.file_path && data.paths && data.paths.length > 0) {
    return { ...data, file_path: data.paths[0] };
  }
  return data;
});

type Input = z.infer<typeof inputSchema>;

export const WriteTool = buildTool({
  name: WRITE_TOOL_NAME,
  aliases: ['create'],
  searchHint: 'file write create new',
  inputSchema,

  async description(input: Input): Promise<string> {
    return `Writes file: ${path.basename(input.file_path)}`;
  },

  userFacingName(): string {
    return 'Write';
  },

  isReadOnly(): boolean {
    return false;
  },

  isDestructive(): boolean {
    return true; // Overwrites files
  },

  isConcurrencySafe(): boolean {
    return false;
  },

  async prompt(): Promise<string> {
    return [
      'Use this tool to CREATE or OVERWRITE files. This is the ONLY reliable way to write files.',
      '',
      'CRITICAL: NEVER use bash heredocs ("cat <<EOF", "@"", or "Set-Content") for writing files.',
      'WriteTool handles encoding, large content, and special characters correctly on all platforms.',
      'Bash heredocs break on Windows with Chinese characters and large files.',
      '',
      'Parameters:',
      '  - file_path: the absolute path to write to',
      '  - content: the complete file content',
      '',
      'For large files (>100KB), WriteTool automatically handles them.',
      'After writing, ALWAYS verify the file was created correctly by using ReadTool.',
    ].join('\n');
  },

  async checkPermissions(input: Input, context: any): Promise<PermissionResult> {
    const mode = (context?.permissionContext?.mode ?? context?.mode) ?? 'default';
    if (mode === 'bypass') return { behavior: 'allow' };
    if (mode === 'acceptEdits') return { behavior: 'allow' };

    const basename = path.basename(input.file_path);
    const isNew = !existsSync(input.file_path);

    return {
      behavior: 'ask',
      message: isNew
        ? `Create new file: ${basename}?`
        : `Overwrite ${basename} (${input.content.length} chars)?`,
    };
  },

  async call(input: Input, context: ToolUseContext): Promise<ToolResult<string>> {
    if (!input.file_path) {
      return {
        data: '',
        content: 'Missing file_path. Use file_path (NOT "paths") to specify the target file path.',
        isError: true,
        title: 'Write Error',
      };
    }
    const filePath = path.resolve(input.file_path);

    // Workspace boundary: refuse writes outside the working directory.
    try {
      assertWithinWorkspace(filePath, workspaceRoots(context.cwd, context.permissionContext.workingDirectories));
    } catch (err: any) {
      return {
        data: '',
        content: `Write blocked: ${err.message}`,
        isError: true,
        title: 'Write Error',
      };
    }

    try {
      // Ensure parent directory exists
      const dir = path.dirname(filePath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }

      const existed = existsSync(filePath);
      await writeFile(filePath, input.content, 'utf-8');
      invalidateFileCache(filePath);

      const lines = input.content.split('\n').length;
      const size = Buffer.byteLength(input.content, 'utf-8');

      const msg = existed
        ? `Overwrote ${path.basename(filePath)} (${lines} lines, ${(size / 1024).toFixed(1)}KB)`
        : `Created ${path.basename(filePath)} (${lines} lines, ${(size / 1024).toFixed(1)}KB)`;

      return {
        data: msg,
        content: msg,
        title: `Write: ${path.basename(filePath)}`,
      };
    } catch (err: any) {
      return {
        data: '',
        content: `Failed to write ${filePath}: ${err.message}`,
        isError: true,
        title: `Write Error: ${path.basename(filePath)}`,
      };
    }
  },

  renderToolUseMessage(input: Input): string {
    const lines = input.content.split('\n').length;
    return `Writing ${path.basename(input.file_path)} (${lines} lines)...`;
  },
});
