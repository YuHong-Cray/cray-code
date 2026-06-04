/**
 * Context builder for Cray Code.
 *
 * Constructs the full system prompt context sent to the LLM each turn.
 * Includes: git status + recent commits, project structure tree,
 * CRAY.md / AGENTS.md, memory files, tool descriptions, and platform info.
 *
 * Matches Claude Code's context.ts design.
 */
import type { ToolUseContext } from './Tool.js';
export interface ContextInput {
    cwd: string;
    projectRoot?: string;
    settings?: {
        provider: string;
        model: string;
        apiKey: string;
        baseUrl: string;
        permissionMode: string;
        maxTurns: number;
        verbose: boolean;
    };
}
export declare function buildContext(input: ContextInput): Promise<ToolUseContext>;
//# sourceMappingURL=context.d.ts.map