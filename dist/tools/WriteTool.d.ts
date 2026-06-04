/**
 * WriteTool — File writing tool for Cray Code.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const WRITE_TOOL_NAME = "write";
export declare const WriteTool: ToolDef<z.ZodEffects<z.ZodObject<{
    file_path: z.ZodString;
    paths: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    content: z.ZodString;
}, "strip", z.ZodTypeAny, {
    content: string;
    file_path: string;
    paths?: string[] | undefined;
}, {
    content: string;
    file_path: string;
    paths?: string[] | undefined;
}>, {
    content: string;
    file_path: string;
    paths?: string[] | undefined;
}, {
    content: string;
    file_path: string;
    paths?: string[] | undefined;
}>, string>;
//# sourceMappingURL=WriteTool.d.ts.map