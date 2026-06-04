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
export declare function askPermission(opts: PermissionPromptOptions): Promise<PromptAnswer>;
/** Resolve a permission prompt synchronously (used in non-interactive mode). */
export declare function askPermissionSync(opts: PermissionPromptOptions): PromptAnswer;
export declare const PERMISSION_MODES: readonly ["default", "acceptEdits", "bypass", "plan"];
export type PermissionMode = (typeof PERMISSION_MODES)[number];
export declare function isMode(value: string): value is PermissionMode;
//# sourceMappingURL=permissionPrompt.d.ts.map