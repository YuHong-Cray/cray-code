/**
 * shellSecurity.ts — Shell command safety helpers for Cray Code.
 *
 * Inspired by DeepSeek Harness's defensive patterns (docs/defensive-patterns.md):
 * - Never hand untrusted output the ambient environment: spawned commands get a
 *   scrubbed env so harness credentials cannot leak into output, `env`, or logs.
 * - A read-only judgement must not be fooled by shell metacharacters that chain
 *   a destructive command after a harmless prefix.
 */

/** Shell characters that let a "read-only" prefix chain into arbitrary commands. */
const SHELL_METACHAR_REGEX = /[;&|<>`$\\]|\n|\r|\$\{|\$\(/;

/**
 * Return whether a command string contains shell control characters that make a
 * prefix-based read-only judgement unsafe (chaining, redirection, substitution).
 */
export function hasShellMetacharacters(command: string): boolean {
  return SHELL_METACHAR_REGEX.test(command);
}

/** Environment variable names that may carry credentials and must be scrubbed. */
const SENSITIVE_ENV_REGEX = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE|CREDENTIAL)/i;

/**
 * Return a copy of an environment with credential-bearing variables removed.
 * Drops `*KEY*`/`*TOKEN*`/`*SECRET*`/`*PASSWORD*` style names so `env` or a
 * spawned command's stderr cannot exfiltrate harness credentials.
 */
export function scrubEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const scrubbed: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (SENSITIVE_ENV_REGEX.test(key)) continue;
    scrubbed[key] = value;
  }
  return scrubbed;
}
