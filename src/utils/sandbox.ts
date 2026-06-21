/**
 * Sandbox utilities for Cray Code.
 *
 * Provides optional sandboxing for bash commands:
 * - Linux: can use nsjail, firejail, or Docker
 * - macOS: can use sandbox-exec or Docker
 * - Windows: can use Windows Sandbox or Docker
 *
 * Disabled by default — enable via CRAY_SANDBOX env var or settings.
 */

const SANDBOX_ENABLED = process.env.CRAY_SANDBOX === 'true' || process.env.CRAY_SANDBOX === '1';

/** Check if sandbox is enabled */
export function isSandboxEnabled(): boolean {
  return SANDBOX_ENABLED;
}

/** Apply sandbox wrapping to a command */
export function applySandbox(command: string, cwd: string): string {
  if (!SANDBOX_ENABLED) return command;

  const platform = process.platform;

  if (platform === 'linux') {
    // Use firejail if available (lightweight, no root needed)
    return `firejail --quiet --noprofile --net=none --read-only=${cwd} --tmpfs=/tmp -- ${command}`;
  }

  if (platform === 'darwin') {
    // macOS: use sandbox-exec with a restrictive profile
    return `sandbox-exec -f "${cwd}/.cray/sandbox.sb" -- ${command}`;
  }

  if (platform === 'win32') {
    // Windows: no built-in sandbox for individual commands
    return command;
  }

  return command;
}

/** Get security-relevant information about a command */
export function analyzeCommandSecurity(command: string): {
  isDestructive: boolean;
  modifiesFilesystem: boolean;
  requiresNetwork: boolean;
  riskLevel: 'low' | 'medium' | 'high';
} {
  const destructive = [
    'rm ', 'rmdir', 'del ', 'format', 'dd ', 'mkfs',
    '> /dev/', 'chmod 777', 'chown',
  ];

  const filesystem = [
    'touch ', 'mkdir', 'cp ', 'mv ', 'cat >', 'echo >',
    'git add', 'git commit', 'npm install', 'pip install',
  ];

  const network = [
    'curl ', 'wget ', 'git clone', 'git fetch', 'git push',
    'npm publish', 'ssh ', 'scp ', 'rsync ',
  ];

  const isDestructive = destructive.some((p) => command.includes(p));
  const modifiesFilesystem = filesystem.some((p) => command.includes(p)) || isDestructive;
  const requiresNetwork = network.some((p) => command.includes(p));

  let riskLevel: 'low' | 'medium' | 'high' = 'low';
  if (isDestructive) riskLevel = 'high';
  else if (modifiesFilesystem && requiresNetwork) riskLevel = 'medium';

  return { isDestructive, modifiesFilesystem, requiresNetwork, riskLevel };
}
