/**
 * NotebookReadTool — Jupyter notebook (.ipynb) reader for Cray Code.
 * Displays cells with their outputs (code, text, visualizations).
 * Matches Claude Code's NotebookRead capabilities.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const NOTEBOOK_READ_TOOL_NAME = "notebook_read";
export declare const NotebookReadTool: ToolDef<z.ZodObject<{
    file_path: z.ZodString;
    pages: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    file_path: string;
    pages?: string | undefined;
}, {
    file_path: string;
    pages?: string | undefined;
}>, string>;
//# sourceMappingURL=NotebookReadTool.d.ts.map