/**
 * WebFetchTool — Fetch and process web content for Cray Code.
 *
 * Security: blocks private/internal IP ranges to prevent SSRF.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const WEB_FETCH_TOOL_NAME = "web_fetch";
export declare const WebFetchTool: ToolDef<z.ZodObject<{
    url: z.ZodString;
    prompt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    prompt: string;
    url: string;
}, {
    prompt: string;
    url: string;
}>, string>;
//# sourceMappingURL=WebFetchTool.d.ts.map