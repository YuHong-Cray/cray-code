/**
 * diff.ts — Simple line-level diff generator for Cray Code.
 *
 * Implements a basic LCS (Longest Common Subsequence) algorithm to produce
 * unified-diff-style output from two strings. No external dependencies.
 *
 * Used by DiffBlock to display before/after file changes.
 */
export interface DiffLine {
    type: 'add' | 'del' | 'ctx';
    text: string;
    oldLineNo?: number;
    newLineNo?: number;
}
export interface DiffHunk {
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
    lines: DiffLine[];
}
export interface DiffResult {
    added: number;
    removed: number;
    hunks: DiffHunk[];
}
/**
 * Generate a unified diff between two strings.
 *
 * @param oldStr - The original string ("before")
 * @param newStr - The modified string ("after")
 * @param contextLines - Number of context lines around each hunk (default 3)
 * @returns DiffResult with added/removed counts and hunks
 */
export declare function generateDiff(oldStr: string, newStr: string, contextLines?: number): DiffResult;
/**
 * Create a diff result from a write operation (all new content).
 */
export declare function writeDiff(content: string): DiffResult;
//# sourceMappingURL=diff.d.ts.map