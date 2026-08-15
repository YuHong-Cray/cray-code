/**
 * BashTool — Shell command execution tool for Cray Code.
 * Supports sandboxing, permission checks, and progress reporting.
 */

import { z } from 'zod';
import { buildTool, type ToolDef, type ToolUseContext, type ToolResult } from '../Tool.js';
import type { PermissionResult } from '../types/permission.js';
import { execFileSync, spawn, execSync } from 'child_process';
import { existsSync } from 'fs';
import { isSandboxEnabled, applySandbox } from '../utils/sandbox.js';
import { hasShellMetacharacters, scrubEnvironment } from '../utils/shellSecurity.js';

export const BASH_TOOL_NAME = 'bash';

/** Hard cap on accumulated stdout+stderr for the streaming (spawn) path. */
const MAX_SPAWN_OUTPUT_BYTES = 10 * 1024 * 1024; // 10MB

// ─── Shell detection ──────────────────────────────────────────

/** Detect the best available shell on this system */
function getShell(): string | true {
  if (process.platform !== 'win32') return true; // Use system default

  // On Windows, prefer Git Bash (shipped with Git for Windows)
  const candidates = [
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\msys64\\usr\\bin\\bash.exe',
    'C:\\cygwin64\\bin\\bash.exe',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return true; // Fallback to cmd.exe (very limited)
}

/**
 * Detect PowerShell-like commands and auto-reject with a helpful message.
 * Prevents cmd.exe from silently hanging on unknown commands.
 */
function isPowerShellCommand(command: string): string | null {
  const trimmed = command.trim().toLowerCase();
  const psPatterns = [
    /^powershell\s/, /^pwsh\s/, /^get-content\b/, /^set-content\b/,
    /^get-childitem\b/, /^get-item\b/, /^copy-item\b/, /^move-item\b/,
    /^remove-item\b/, /^new-item\b/, /^invoke-\w/, /^start-\w/,
    /^test-\w/, /^select-\w/, /^where-\w/, /^foreach-\w/,
    /^write-\w/, /^out-\w/, /^convertto-\w/, /^set-\w/,
    /@"/, /"\s*-Path\s/, /-Raw\b/, /-Encoding\b/,
  ];
  for (const p of psPatterns) {
    if (p.test(trimmed)) {
      return `PowerShell command detected: "${command.slice(0, 80)}". Use bash syntax instead. Examples:\n  cat file.txt (not Get-Content)\n  grep pattern file (not Select-String)\n  ls (not Get-ChildItem)\n  cp source dest (not Copy-Item)`;
    }
  }
  return null;
}

const inputSchema = z.object({
  command: z.string().describe('The shell command to execute — use bash/Unix syntax'),
  description: z.string().describe('Clear, concise description of what this command does'),
  timeout: z.number().optional().describe('Optional timeout in milliseconds (max 600000)'),
  workdir: z.string().optional().describe('Working directory for the command'),
});

type Input = z.infer<typeof inputSchema>;

export const BashTool = buildTool({
  name: BASH_TOOL_NAME,
  aliases: ['shell', 'exec'],
  searchHint: 'bash shell command execution',
  inputSchema,

  async description(input: Input): Promise<string> {
    return `Executes: ${input.command}`;
  },

  userFacingName(): string {
    return 'Bash';
  },

  isReadOnly(input: Input): boolean {
    // A command containing shell metacharacters can chain or redirect after a
    // harmless prefix, so it can never be trusted as read-only.
    const trimmed = input.command.trim();
    if (hasShellMetacharacters(trimmed)) return false;

    // Heuristic: commands starting with read-only verbs
    const readOnlyPrefixes = ['ls', 'cat', 'head', 'tail', 'grep', 'find', 'wc', 'du', 'df', 'ps', 'top', 'htop', 'who', 'w', 'uptime', 'uname', 'hostname', 'date', 'echo', 'pwd', 'printenv', 'which', 'whereis', 'type', 'stat', 'file', 'id', 'groups', 'getent', 'git status', 'git log', 'git diff', 'git branch', 'git show', 'npm list', 'npm view', 'node -v', 'node --version'];
    const cmd = trimmed.toLowerCase();
    return readOnlyPrefixes.some(prefix => cmd.startsWith(prefix));
  },

  isDestructive(input: Input): boolean {
    const dangerous = ['rm ', 'rmdir', 'dd ', 'mkfs', '> /dev/', ':(){', 'chmod 777', 'sudo ', 'chown', 'kill ', 'pkill', 'shutdown', 'reboot', 'format'];
    return dangerous.some(d => input.command.includes(d));
  },

  isConcurrencySafe(): boolean {
    return false; // Bash operations should be serialized
  },

  async checkPermissions(input: Input, context: any): Promise<PermissionResult> {
    const mode = context?.permissionContext?.mode ?? context?.mode ?? 'default';

    // Always deny obviously dangerous commands — even in bypass mode, so a
    // catastrophic pattern is never silently executed.
    if (bashSecurity.isDangerous(input.command)) {
      return { behavior: 'deny', message: 'Dangerous command blocked by Cray Code security.' };
    }

    if (mode === 'bypass') return { behavior: 'allow' };

    if (this.isReadOnly?.(input)) {
      return { behavior: 'allow' };
    }

    if (mode === 'acceptEdits') {
      return { behavior: 'ask', message: `Allow bash: ${input.command.slice(0, 80)}?` };
    }

    return { behavior: 'ask', message: `Execute: ${input.command.slice(0, 80)}?` };
  },

  async call(input: Input, context: ToolUseContext): Promise<ToolResult<string>> {
    const timeout = Math.min(input.timeout ?? 120_000, 600_000);
    const cwd = input.workdir ?? context.cwd;

    // Auto-reject PowerShell commands with helpful message
    const psRejection = isPowerShellCommand(input.command);
    if (psRejection) {
      return {
        data: '',
        content: psRejection,
        isError: true,
        title: `Bash: invalid command`,
      };
    }

    const shell = getShell();
    const shellLabel = typeof shell === 'string' ? shell : (process.platform === 'win32' ? 'cmd.exe' : '/bin/bash');

    return new Promise((resolve) => {
      let command = input.command;
      if (isSandboxEnabled()) {
        command = applySandbox(command, cwd);
      }

      try {
        // For simple commands without shell features, use execFileSync for safety
        // When shell is active, pass command as string to avoid DEP0190 warning
        if (!hasShellMetacharacters(command)) {
          const result = shell
            ? execSync(command, { cwd, timeout, encoding: 'utf-8', shell: shell as string | undefined, maxBuffer: 10 * 1024 * 1024, env: scrubEnvironment() })
            : (() => {
                const [cmd, ...args] = parseCommandArgs(command);
                return execFileSync(cmd, args, { cwd, timeout, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024, env: scrubEnvironment() });
              })();

          const truncated = result.length > 100_000;
          const output = truncated ? result.slice(0, 100_000) + '\n... [truncated]' : result;

          resolve({
            data: output,
            content: output,
            truncated,
            title: `Bash: ${input.command.slice(0, 60)}`,
          });
          return;
        }

        // For piped/chained commands, use spawn with bash (no args array — avoids DEP0190)
        const child = spawn(command, {
          cwd,
          timeout,
          shell,
          env: scrubEnvironment(),
          // Detach on POSIX so `killProcessTree` can signal the whole process
          // group (negative pid) and reach grandchildren the shell spawned.
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        let outputOverflow = false;
        let killed = false;

        // Abort signal — kill process tree when cancelled
        const onAbort = () => {
          if (killed) return;
          killed = true;
          killProcessTree(child.pid!, 'SIGTERM');
          if (!resolved) {
            resolved = true;
            resolve({
              data: stdout || '',
              content: stdout || 'Command cancelled.',
              isError: true,
              title: `Bash (cancelled): ${input.command.slice(0, 60)}`,
            });
          }
        };
        context.abortSignal.addEventListener('abort', onAbort, { once: true });

        let resolved = false;
        const timeoutTimer = setTimeout(() => {
          if (!killed) {
            killed = true;
            killProcessTree(child.pid!, 'SIGTERM');
            if (!resolved) {
              resolved = true;
              const output = stdout || stderr || 'Command timed out';
              resolve({
                data: output,
                content: output,
                isError: true,
                title: `Bash (timeout ${timeout}ms): ${input.command.slice(0, 60)}`,
              });
            }
          }
        }, timeout);

        child.stdout.on('data', (chunk: Buffer) => {
          if (outputOverflow) return;
          stdout += chunk.toString();
          if (stdout.length + stderr.length > MAX_SPAWN_OUTPUT_BYTES) {
            outputOverflow = true;
            // Stop the flood: drop further chunks, let the command finish or time out.
          }
        });

        child.stderr.on('data', (chunk: Buffer) => {
          if (outputOverflow) return;
          stderr += chunk.toString();
          if (stdout.length + stderr.length > MAX_SPAWN_OUTPUT_BYTES) {
            outputOverflow = true;
          }
        });

        child.on('close', (code) => {
          clearTimeout(timeoutTimer);
          context.abortSignal.removeEventListener('abort', onAbort);
          if (resolved) return;
          resolved = true;
          const combined = stderr ? `[stderr]\n${stderr}\n[stdout]\n${stdout}` : stdout;
          const truncated = combined.length > 100_000 || outputOverflow;
          const result = truncated ? combined.slice(0, 100_000) + '\n... [truncated]' : combined;

          resolve({
            data: result,
            content: result,
            isError: code !== 0,
            truncated,
            title: `Bash (exit ${code}): ${input.command.slice(0, 60)}`,
          });
        });

        child.on('error', (err) => {
          clearTimeout(timeoutTimer);
          context.abortSignal.removeEventListener('abort', onAbort);
          if (resolved) return;
          resolved = true;
          resolve({
            data: '',
            content: `Failed to execute: ${err.message}`,
            isError: true,
            title: `Bash Error: ${input.command.slice(0, 60)}`,
          });
        });
      } catch (err: any) {
        const output = err.stdout || err.stderr || err.message || 'Unknown error';
        resolve({
          data: output,
          content: output,
          isError: true,
          truncated: output.length > 100_000,
          title: `Bash Error: ${input.command.slice(0, 60)}`,
        });
      }
    });
  },

  renderToolUseMessage(input: Input): string {
    return `$ ${input.command}`;
  },

  renderToolResultMessage(result: ToolResult<string>): string {
    if (result.isError) return `Bash failed: ${result.content?.slice(0, 200)}`;
    if (result.truncated) return `${result.content?.slice(0, 500)}\n... [output truncated]`;
    return result.content ?? '';
  },

  async prompt(): Promise<string> {
    return [
      '- BashTool: Executes shell commands using bash syntax. Use for running builds, tests, git',
      '  operations, package management (npm, pip, cargo), and file system operations.',
      '  IMPORTANT: Prefer dedicated tools (Read, Write, Glob, Grep) over bash equivalents.',
      '  NEVER use bash heredocs (cat <<EOF) to write files — use WriteTool instead.',
      '  Always use Unix-style paths (forward slashes) even on Windows.',
      '  Always provide a clear description with each command.',
      '  Timeout: default 120s, max 600s. Use bash for commands that other tools cannot handle.',
    ].join('\n');
  },
});

/**
 * Security functions for shell command analysis
 */
export const bashSecurity = {
  /** Check if a command contains known dangerous patterns */
  isDangerous(command: string): boolean {
    const patterns = [
      /rm\s+-rf\s+\//,
      />\s*\/dev\/sd[a-z]/,
      /mkfs\./,
      /dd\s+if=/,
      /chmod\s+777\s+\//,
      />\s*\/etc\//,
      /:\(\)\s*\{\s*:\|:&\s*\};:/,
    ];
    return patterns.some(p => p.test(command));
  },

  /** Get the base command for categorization */
  getBaseCommand(command: string): string {
    return command.trim().split(/\s+/)[0] || '';
  },
};

/**
 * Kill a process and its children. On Windows uses taskkill /T /F to
 * force-kill the entire process tree. On POSIX uses SIGTERM then SIGKILL.
 */
function killProcessTree(pid: number, signal: string = 'SIGTERM'): void {
  try {
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /T /F /PID ${pid}`, { timeout: 3000, stdio: 'ignore' });
      } catch { /* process may already be dead */ }
    } else {
      try {
        process.kill(-pid, signal);
      } catch { /* fallback: kill just the pid */ }
      try {
        process.kill(pid, signal);
      } catch { /* already dead */ }

      // Escalate to SIGKILL after a grace period to reap grandchildren that
      // ignored SIGTERM; the spawn is detached so the group still exists.
      if (signal === 'SIGTERM') {
        const escalate = setTimeout(() => {
          try { process.kill(-pid, 'SIGKILL'); } catch { /* group gone */ }
          try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
        }, 3000);
        escalate.unref?.();
      }
    }
  } catch { /* ignore kill errors */ }
}

/** Parse a command string into [command, ...args] for execFileSync */
function parseCommandArgs(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inQuote: string | null = null;

  for (let i = 0; i < command.length; i++) {
    const char = command[i];

    if (inQuote) {
      if (char === inQuote) {
        inQuote = null;
      } else {
        current += char;
      }
    } else if (char === '"' || char === "'") {
      inQuote = char;
    } else if (char === ' ' || char === '\t') {
      if (current) {
        parts.push(current);
        current = '';
      }
    } else {
      current += char;
    }
  }

  if (current) {
    parts.push(current);
  }

  return parts;
}
