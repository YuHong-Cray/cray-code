/**
 * GrepTool — Content search tool using regex for Cray Code.
 * Uses parallel reads with concurrency limit for speed.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const GREP_TOOL_NAME = "grep";
export declare const GrepTool: ToolDef<z.ZodObject<{
    pattern: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
    glob: z.ZodOptional<z.ZodString>;
    output_mode: z.ZodDefault<z.ZodOptional<z.ZodEnum<["content", "files_with_matches", "count"]>>>;
    ignore_case: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    max_results: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
}, "strip", z.ZodTypeAny, {
    pattern: string;
    output_mode: "content" | "files_with_matches" | "count";
    ignore_case: boolean;
    max_results: number;
    glob?: string | undefined;
    path?: string | undefined;
}, {
    pattern: string;
    glob?: string | undefined;
    path?: string | undefined;
    output_mode?: "content" | "files_with_matches" | "count" | undefined;
    ignore_case?: boolean | undefined;
    max_results?: number | undefined;
}>, string>;
//# sourceMappingURL=GrepTool.d.ts.map