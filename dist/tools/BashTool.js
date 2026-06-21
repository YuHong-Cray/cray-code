/**
 * BashTool — Shell command execution tool for Cray Code.
 * Supports sandboxing, permission checks, and progress reporting.
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
import { execFileSync, spawn, execSync } from 'child_process';
import { existsSync } from 'fs';
import { isSandboxEnabled, applySandbox } from '../utils/sandbox.js';
export const BASH_TOOL_NAME = 'bash';
// ─── Shell detection ──────────────────────────────────────────
/** Detect the best available shell on this system */
function getShell() {
    if (process.platform !== 'win32')
        return true; // Use system default
    // On Windows, prefer Git Bash (shipped with Git for Windows)
    const candidates = [
        'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
        'C:\\Program Files\\Git\\bin\\bash.exe',
        'C:\\msys64\\usr\\bin\\bash.exe',
        'C:\\cygwin64\\bin\\bash.exe',
    ];
    for (const c of candidates) {
        if (existsSync(c))
            return c;
    }
    return true; // Fallback to cmd.exe (very limited)
}
/**
 * Detect PowerShell-like commands and auto-reject with a helpful message.
 * Prevents cmd.exe from silently hanging on unknown commands.
 */
function isPowerShellCommand(command) {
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
export const BashTool = buildTool({
    name: BASH_TOOL_NAME,
    aliases: ['shell', 'exec'],
    searchHint: 'bash shell command execution',
    inputSchema,
    async description(input) {
        return `Executes: ${input.command}`;
    },
    userFacingName() {
        return 'Bash';
    },
    isReadOnly(input) {
        // Heuristic: commands starting with read-only verbs
        const readOnlyPrefixes = ['ls', 'cat', 'head', 'tail', 'grep', 'find', 'wc', 'du', 'df', 'ps', 'top', 'htop', 'who', 'w', 'uptime', 'uname', 'hostname', 'date', 'echo', 'pwd', 'env', 'printenv', 'which', 'whereis', 'type', 'stat', 'file', 'id', 'groups', 'getent', 'git status', 'git log', 'git diff', 'git branch', 'git show', 'npm list', 'npm view', 'node -v', 'node --version'];
        const cmd = input.command.trim().toLowerCase();
        return readOnlyPrefixes.some(prefix => cmd.startsWith(prefix));
    },
    isDestructive(input) {
        const dangerous = ['rm ', 'rmdir', 'dd ', 'mkfs', '> /dev/', ':(){', 'chmod 777', 'sudo ', 'chown', 'kill ', 'pkill', 'shutdown', 'reboot', 'format'];
        return dangerous.some(d => input.command.includes(d));
    },
    isConcurrencySafe() {
        return false; // Bash operations should be serialized
    },
    async checkPermissions(input, context) {
        const mode = context?.permissionContext?.mode ?? context?.mode ?? 'default';
        if (mode === 'bypass')
            return { behavior: 'allow' };
        // Always deny obviously dangerous commands
        const blocklist = ['rm -rf /', 'dd if=', 'mkfs.', ':(){ :|:& };:', '> /dev/sda', 'fork bomb'];
        if (blocklist.some(b => input.command.includes(b))) {
            return { behavior: 'deny', message: 'Dangerous command blocked by Cray Code security.' };
        }
        if (this.isReadOnly?.(input)) {
            return { behavior: 'allow' };
        }
        if (mode === 'acceptEdits') {
            return { behavior: 'ask', message: `Allow bash: ${input.command.slice(0, 80)}?` };
        }
        return { behavior: 'ask', message: `Execute: ${input.command.slice(0, 80)}?` };
    },
    async call(input, context) {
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
                if (!command.includes('&&') && !command.includes('|') && !command.includes(';') && !command.includes('>') && !command.includes('<')) {
                    const result = shell
                        ? execSync(command, { cwd, timeout, encoding: 'utf-8', shell: shell, maxBuffer: 10 * 1024 * 1024 })
                        : (() => {
                            const [cmd, ...args] = parseCommandArgs(command);
                            return execFileSync(cmd, args, { cwd, timeout, encoding: 'utf-8', maxBuffer: 10 * 1024 * 1024 });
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
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                let stdout = '';
                let stderr = '';
                let killed = false;
                // Abort signal — kill process tree when cancelled
                const onAbort = () => {
                    if (killed)
                        return;
                    killed = true;
                    killProcessTree(child.pid, 'SIGTERM');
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
                        killProcessTree(child.pid, 'SIGTERM');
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
                child.stdout.on('data', (chunk) => {
                    stdout += chunk.toString();
                });
                child.stderr.on('data', (chunk) => {
                    stderr += chunk.toString();
                });
                child.on('close', (code) => {
                    clearTimeout(timeoutTimer);
                    context.abortSignal.removeEventListener('abort', onAbort);
                    if (resolved)
                        return;
                    resolved = true;
                    const combined = stderr ? `[stderr]\n${stderr}\n[stdout]\n${stdout}` : stdout;
                    const truncated = combined.length > 100_000;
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
                    if (resolved)
                        return;
                    resolved = true;
                    resolve({
                        data: '',
                        content: `Failed to execute: ${err.message}`,
                        isError: true,
                        title: `Bash Error: ${input.command.slice(0, 60)}`,
                    });
                });
            }
            catch (err) {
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
    renderToolUseMessage(input) {
        return `$ ${input.command}`;
    },
    renderToolResultMessage(result) {
        if (result.isError)
            return `Bash failed: ${result.content?.slice(0, 200)}`;
        if (result.truncated)
            return `${result.content?.slice(0, 500)}\n... [output truncated]`;
        return result.content ?? '';
    },
    async prompt() {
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
    isDangerous(command) {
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
    getBaseCommand(command) {
        return command.trim().split(/\s+/)[0] || '';
    },
};
/**
 * Kill a process and its children. On Windows uses taskkill /T /F to
 * force-kill the entire process tree. On POSIX uses SIGTERM then SIGKILL.
 */
function killProcessTree(pid, signal = 'SIGTERM') {
    try {
        if (process.platform === 'win32') {
            try {
                execSync(`taskkill /T /F /PID ${pid}`, { timeout: 3000, stdio: 'ignore' });
            }
            catch { /* process may already be dead */ }
        }
        else {
            try {
                process.kill(-pid, signal);
            }
            catch { /* fallback: kill just the pid */ }
            try {
                process.kill(pid, signal);
            }
            catch { /* already dead */ }
        }
    }
    catch { /* ignore kill errors */ }
}
/** Parse a command string into [command, ...args] for execFileSync */
function parseCommandArgs(command) {
    const parts = [];
    let current = '';
    let inQuote = null;
    for (let i = 0; i < command.length; i++) {
        const char = command[i];
        if (inQuote) {
            if (char === inQuote) {
                inQuote = null;
            }
            else {
                current += char;
            }
        }
        else if (char === '"' || char === "'") {
            inQuote = char;
        }
        else if (char === ' ' || char === '\t') {
            if (current) {
                parts.push(current);
                current = '';
            }
        }
        else {
            current += char;
        }
    }
    if (current) {
        parts.push(current);
    }
    return parts;
}
//# sourceMappingURL=BashTool.js.map