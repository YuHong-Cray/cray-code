/**
 * GlobTool — Fast file pattern matching for Cray Code.
 *
 * Uses ripgrep (`rg --files --glob`) when available for speed.
 * Falls back to the `glob` npm package when ripgrep is not installed.
 *
 * Claude Code pattern: tools/GlobTool/GlobTool.ts
 */
import { z } from 'zod';
export declare const GLOB_TOOL_NAME = "glob";
export declare const GlobTool: import("../Tool.js").ToolDef<z.ZodObject<{
    pattern: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
    maxResults: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
}, "strip", z.ZodTypeAny, {
    pattern: string;
    maxResults: number;
    path?: string | undefined;
}, {
    pattern: string;
    path?: string | undefined;
    maxResults?: number | undefined;
}>, string[]>;
//# sourceMappingURL=GlobTool.d.ts.map