/**
 * MCPTool — Model Context Protocol integration for Cray Code.
 * Dynamically wraps external MCP server tools for use by the LLM agent.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const MCP_TOOL_NAME = "mcp";
declare const inputSchema: z.ZodObject<{
    server: z.ZodString;
    tool: z.ZodString;
    arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "passthrough", z.ZodTypeAny, z.objectOutputType<{
    server: z.ZodString;
    tool: z.ZodString;
    arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, z.ZodTypeAny, "passthrough">, z.objectInputType<{
    server: z.ZodString;
    tool: z.ZodString;
    arguments: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, z.ZodTypeAny, "passthrough">>;
/** Create a wrapped MCP tool instance for a specific MCP server tool */
export declare function createMCPTool(serverName: string, toolName: string, toolDescription: string, toolInputSchema: Record<string, unknown>): ToolDef<typeof inputSchema, string>;
export {};
//# sourceMappingURL=MCPTool.d.ts.map