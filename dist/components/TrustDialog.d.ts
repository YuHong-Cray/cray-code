/**
 * TrustDialog — Working directory trust confirmation.
 *
 * Mirrors Claude Code's TrustDialog: on first launch in a directory,
 * asks the user to confirm they trust this folder before the agent is
 * allowed to read, edit, or execute files within it.
 *
 * Trust is persisted to ~/.cray/trusted_projects.json.
 */
import React from 'react';
export declare function isDirectoryTrusted(dir: string): boolean;
export declare function trustDirectory(dir: string): void;
interface Props {
    cwd: string;
    onAccept: () => void;
    onReject: () => void;
}
export declare const TrustDialog: React.FC<Props>;
export {};
//# sourceMappingURL=TrustDialog.d.ts.map