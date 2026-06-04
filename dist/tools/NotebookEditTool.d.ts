/**
 * NotebookEditTool — Jupyter notebook (.ipynb) cell editor for Cray Code.
 * Supports replace, insert, and delete operations on individual cells.
 * Matches Claude Code's NotebookEdit capabilities.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const NOTEBOOK_EDIT_TOOL_NAME = "notebook_edit";
export declare const NotebookEditTool: ToolDef<z.ZodObject<{
    notebook_path: z.ZodString;
    cell_id: z.ZodOptional<z.ZodString>;
    new_source: z.ZodString;
    cell_type: z.ZodOptional<z.ZodEnum<["code", "markdown"]>>;
    edit_mode: z.ZodDefault<z.ZodOptional<z.ZodEnum<["replace", "insert", "delete"]>>>;
}, "strip", z.ZodTypeAny, {
    notebook_path: string;
    new_source: string;
    edit_mode: "replace" | "insert" | "delete";
    cell_id?: string | undefined;
    cell_type?: "code" | "markdown" | undefined;
}, {
    notebook_path: string;
    new_source: string;
    cell_id?: string | undefined;
    cell_type?: "code" | "markdown" | undefined;
    edit_mode?: "replace" | "insert" | "delete" | undefined;
}>, string>;
//# sourceMappingURL=NotebookEditTool.d.ts.map