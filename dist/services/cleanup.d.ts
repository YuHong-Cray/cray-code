/**
 * cleanup.ts — Temporary file cleanup service for Cray Code.
 *
 * Cleans up unnecessary files generated during task execution:
 * - Pasted images in ~/.cray/pasted/ (temp clipboard images)
 * - Old session JSONL files (optional, configurable retention)
 * - Temp files from sub-agent execution
 *
 * Called automatically after each task completes.
 */
export interface CleanupOptions {
    /** Delete pasted temp images (default: true) */
    cleanPastedImages?: boolean;
    /** Delete session files older than N days (0 = never) */
    sessionRetentionDays?: number;
    /** Max age in ms for pasted images (default: 1 hour) */
    pastedImageMaxAgeMs?: number;
}
export interface CleanupResult {
    deletedCount: number;
    freedBytes: number;
    details: string[];
}
/** Run cleanup of temporary files after task execution */
export declare function runCleanup(options?: CleanupOptions): CleanupResult;
/** Clean up the pasted/ directory entirely (call on shutdown) */
export declare function cleanAllPastedImages(): CleanupResult;
//# sourceMappingURL=cleanup.d.ts.map