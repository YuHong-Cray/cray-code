/**
 * TodoWriteTool — Task list management for Cray Code.
 *
 * Enhanced implementation inspired by Claude Code's TodoWrite system.
 * Key improvements:
 * - Comprehensive prompt() teaching the model WHEN and HOW to use the tool
 * - Todos persisted in AppState for cross-turn tracking
 * - Post-execution reminder to keep using the tool
 * - Verification nudge when closing many tasks without verification
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const TODO_WRITE_TOOL_NAME = "TodoWrite";
export declare const TodoWriteTool: ToolDef<z.ZodObject<{
    todos: z.ZodArray<z.ZodObject<{
        content: z.ZodString;
        status: z.ZodEnum<["pending", "in_progress", "completed"]>;
        activeForm: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        status: "completed" | "pending" | "in_progress";
        content: string;
        activeForm: string;
    }, {
        status: "completed" | "pending" | "in_progress";
        content: string;
        activeForm: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    todos: {
        status: "completed" | "pending" | "in_progress";
        content: string;
        activeForm: string;
    }[];
}, {
    todos: {
        status: "completed" | "pending" | "in_progress";
        content: string;
        activeForm: string;
    }[];
}>, string>;
//# sourceMappingURL=TodoWriteTool.d.ts.map