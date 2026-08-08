/**
 * ripgrep.ts — Ripgrep wrapper for Cray Code search tools.
 *
 * Auto-detects whether `rg` is available on the system.
 * If not, fallback functions use the old glob/readline approach.
 * Claude Code pattern: utils/ripgrep.ts
 */
export declare function hasRipgrep(): boolean;
export interface GlobOptions {
    pattern: string;
    cwd: string;
    maxResults?: number;
    signal?: AbortSignal;
}
export interface GlobResult {
    files: string[];
    truncated: boolean;
}
/** Glob using `rg --files --glob <pattern>`. Falls back to glob npm package. */
export declare function globFiles(opts: GlobOptions): Promise<GlobResult>;
export interface GrepOptions {
    pattern: string;
    cwd: string;
    glob?: string;
    type?: string;
    outputMode?: 'content' | 'files_with_matches' | 'count';
    context?: number;
    beforeContext?: number;
    afterContext?: number;
    caseInsensitive?: boolean;
    multiline?: boolean;
    headLimit?: number;
    offset?: number;
    maxColumns?: number;
    signal?: AbortSignal;
}
export interface GrepMatch {
    file: string;
    line: number;
    content: string;
}
export interface GrepResult {
    mode: string;
    files: string[];
    matches: GrepMatch[];
    content: string;
    numMatches: number;
    appliedLimit?: number;
    appliedOffset?: number;
}
/** Search using ripgrep. Falls back to custom readline search. */
export declare function grepSearch(opts: GrepOptions): Promise<GrepResult>;
//# sourceMappingURL=ripgrep.d.ts.map