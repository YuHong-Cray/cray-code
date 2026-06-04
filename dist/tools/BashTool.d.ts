/**
 * BashTool — Shell command execution tool for Cray Code.
 * Supports sandboxing, permission checks, and progress reporting.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const BASH_TOOL_NAME = "bash";
export declare const BashTool: ToolDef<z.ZodObject<{
    command: z.ZodString;
    description: z.ZodString;
    timeout: z.ZodOptional<z.ZodNumber>;
    workdir: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    command: string;
    description: string;
    workdir?: string | undefined;
    timeout?: number | undefined;
}, {
    command: string;
    description: string;
    workdir?: string | undefined;
    timeout?: number | undefined;
}>, string>;
/**
 * Security functions for shell command analysis
 */
export declare const bashSecurity: {
    /** Check if a command contains known dangerous patterns */
    isDangerous(command: string): boolean;
    /** Get the base command for categorization */
    getBaseCommand(command: string): string;
};
//# sourceMappingURL=BashTool.d.ts.map