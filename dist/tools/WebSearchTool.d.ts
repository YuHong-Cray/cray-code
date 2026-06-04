/**
 * WebSearchTool — Web search capability for Cray Code.
 * Uses a configurable search backend (default: free API).
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const WEB_SEARCH_TOOL_NAME = "web_search";
export declare const WebSearchTool: ToolDef<z.ZodObject<{
    query: z.ZodString;
    max_results: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
}, "strip", z.ZodTypeAny, {
    max_results: number;
    query: string;
}, {
    query: string;
    max_results?: number | undefined;
}>, string>;
//# sourceMappingURL=WebSearchTool.d.ts.map