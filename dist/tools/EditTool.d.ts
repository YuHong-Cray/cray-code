/**
 * EditTool — Precise string-replacement file editing for Cray Code.
 * Uses exact string matching for safe edits, same pattern as Claude Code's FileEditTool.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const EDIT_TOOL_NAME = "edit";
export declare const EditTool: ToolDef<z.ZodObject<{
    file_path: z.ZodString;
    old_string: z.ZodString;
    new_string: z.ZodString;
    replace_all: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, "strip", z.ZodTypeAny, {
    file_path: string;
    old_string: string;
    new_string: string;
    replace_all: boolean;
}, {
    file_path: string;
    old_string: string;
    new_string: string;
    replace_all?: boolean | undefined;
}>, string>;
//# sourceMappingURL=EditTool.d.ts.map