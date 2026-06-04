/**
 * ReadTool — File reading tool for Cray Code.
 * Supports text files, PDFs, images, and notebooks.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const READ_TOOL_NAME = "read";
export declare const ReadTool: ToolDef<z.ZodObject<{
    file_path: z.ZodString;
    offset: z.ZodOptional<z.ZodNumber>;
    limit: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    file_path: string;
    offset?: number | undefined;
    limit?: number | undefined;
}, {
    file_path: string;
    offset?: number | undefined;
    limit?: number | undefined;
}>, string>;
//# sourceMappingURL=ReadTool.d.ts.map