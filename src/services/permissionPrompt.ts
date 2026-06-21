/**
 * Interactive Permission Prompt for Cray Code.
 *
 * When a tool requests permission (behavior: 'ask'), this module
 * renders a Y/N prompt inline in the terminal and waits for the user.
 *
 * Rules:
 *   Y / Yes / y / yes → allow
 *   N / No / n / no   → deny
 *   Enter              → deny (default safe)
 *   A / a              → allow ALL subsequent asks this session
 *
 * Mode 'bypass' skips all prompts.
 * Mode 'acceptEdits' skips write/edit, prompts for bash.
 * Mode 'default' prompts for all destructive operations.
 */

import readline from 'readline';

export type PromptAnswer = 'allow' | 'deny' | 'allowAll';

export interface PermissionPromptOptions {
  /** What the tool wants to do */
  message: string;
  /** Current permission mode */
  mode: string;
  /** Whether "allow all" has been set this session */
  allowAllActive: boolean;
  /** Abort signal to cancel the prompt */
  signal?: AbortSignal;
}

/**
 * Returns 'allow' | 'deny' | 'allowAll'.
 * Call this from the tool execution layer before running a tool.
 */
export async function askPermission(opts: PermissionPromptOptions): Promise<PromptAnswer> {
  if (opts.mode === 'bypass') return 'allow';
  if (opts.allowAllActive) return 'allow';

  // Write/Edit operations in acceptEdits mode are auto-allowed
  const isFileOp =
    opts.message.toLowerCase().includes('write') ||
    opts.message.toLowerCase().includes('edit') ||
    opts.message.toLowerCase().includes('create') ||
    opts.message.toLowerCase().includes('overwrite');

  if (opts.mode === 'acceptEdits' && isFileOp) return 'allow';

  // Build the prompt
  const text = `\n  ⚡ ${opts.message}\n  [Y] yes  [N] no (default)  [A] allow all  → `;
  process.stderr.write(text);

  const answer = await readLine(opts.signal);
  process.stderr.write('\n');

  const trimmed = answer.trim().toLowerCase();

  if (trimmed === 'y' || trimmed === 'yes') return 'allow';
  if (trimmed === 'a' || trimmed === 'allow' || trimmed === 'allow all') return 'allowAll';
  // Default: deny
  return 'deny';
}

/** Resolve a permission prompt synchronously (used in non-interactive mode). */
export function askPermissionSync(opts: PermissionPromptOptions): PromptAnswer {
  if (opts.mode === 'bypass') return 'allow';
  if (opts.allowAllActive) return 'allow';
  return 'deny'; // non-interactive → safe default
}

// ─── Read a single line from stdin ─────────────────────────────────

function readLine(signal?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    let resolved = false;

    const onSig = () => {
      if (!resolved) { resolved = true; rl.close(); resolve('n'); }
    };
    signal?.addEventListener('abort', onSig, { once: true });

    rl.question('', (answer) => {
      if (!resolved) { resolved = true; signal?.removeEventListener('abort', onSig); rl.close(); resolve(answer); }
    });
  });
}

// ─── Permission Mode Helpers ──────────────────────────────────────

export const PERMISSION_MODES = ['default', 'acceptEdits', 'bypass', 'plan'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

export function isMode(value: string): value is PermissionMode {
  return PERMISSION_MODES.includes(value as PermissionMode);
}
