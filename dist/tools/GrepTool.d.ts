/**
 * GrepTool — Full-text regex content search for Cray Code.
 *
 * Uses ripgrep (rg) when available — supports context lines, file type filtering,
 * multiline mode, case-insensitive search, cursor-based pagination.
 * Falls back to Node.js readline-based search when ripgrep is not installed.
 *
 * Claude Code pattern: tools/GrepTool/GrepTool.ts
 */
import { z } from 'zod';
export declare const GREP_TOOL_NAME = "grep";
export declare const GrepTool: import("../Tool.js").ToolDef<z.ZodObject<{
    pattern: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
    glob: z.ZodOptional<z.ZodString>;
    type: z.ZodOptional<z.ZodString>;
    output_mode: z.ZodDefault<z.ZodOptional<z.ZodEnum<["content", "files_with_matches", "count"]>>>;
    before_context: z.ZodOptional<z.ZodNumber>;
    after_context: z.ZodOptional<z.ZodNumber>;
    context: z.ZodOptional<z.ZodNumber>;
    ignore_case: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    head_limit: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    offset: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    multiline: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, "strip", z.ZodTypeAny, {
    offset: number;
    pattern: string;
    output_mode: "content" | "files_with_matches" | "count";
    ignore_case: boolean;
    head_limit: number;
    multiline: boolean;
    type?: string | undefined;
    glob?: string | undefined;
    context?: number | undefined;
    path?: string | undefined;
    before_context?: number | undefined;
    after_context?: number | undefined;
}, {
    pattern: string;
    type?: string | undefined;
    glob?: string | undefined;
    context?: number | undefined;
    path?: string | undefined;
    offset?: number | undefined;
    output_mode?: "content" | "files_with_matches" | "count" | undefined;
    before_context?: number | undefined;
    after_context?: number | undefined;
    ignore_case?: boolean | undefined;
    head_limit?: number | undefined;
    multiline?: boolean | undefined;
}>, string>;
//# sourceMappingURL=GrepTool.d.ts.map