/**
 * GlobTool — Fast file pattern matching for Cray Code.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const GLOB_TOOL_NAME = "glob";
export declare const GlobTool: ToolDef<z.ZodObject<{
    pattern: z.ZodString;
    path: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    pattern: string;
    path?: string | undefined;
}, {
    pattern: string;
    path?: string | undefined;
}>, string[]>;
//# sourceMappingURL=GlobTool.d.ts.map