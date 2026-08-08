/**
 * WebSearchTool — Real web search capability for Cray Code.
 *
 * Uses DuckDuckGo HTML search (free, no API key required).
 * Falls back to instant answer API when HTML search fails.
 * Supports domain filtering (allowed/blocked) and result limits.
 *
 * Since Cray Code supports multiple providers (DeepSeek, OpenAI, etc.),
 * we use a direct web search implementation that works with any provider.
 */
import { z } from 'zod';
export declare const WEB_SEARCH_TOOL_NAME = "web_search";
export declare const WebSearchTool: import("../Tool.js").ToolDef<z.ZodObject<{
    query: z.ZodString;
    max_results: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    allowed_domains: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    blocked_domains: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    query: string;
    max_results: number;
    allowed_domains?: string[] | undefined;
    blocked_domains?: string[] | undefined;
}, {
    query: string;
    max_results?: number | undefined;
    allowed_domains?: string[] | undefined;
    blocked_domains?: string[] | undefined;
}>, string>;
//# sourceMappingURL=WebSearchTool.d.ts.map