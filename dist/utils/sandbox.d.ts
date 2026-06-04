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
/** Check if sandbox is enabled */
export declare function isSandboxEnabled(): boolean;
/** Apply sandbox wrapping to a command */
export declare function applySandbox(command: string, cwd: string): string;
/** Get security-relevant information about a command */
export declare function analyzeCommandSecurity(command: string): {
    isDestructive: boolean;
    modifiesFilesystem: boolean;
    requiresNetwork: boolean;
    riskLevel: 'low' | 'medium' | 'high';
};
//# sourceMappingURL=sandbox.d.ts.map