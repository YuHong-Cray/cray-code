/**
 * MCPTool — Model Context Protocol integration for Cray Code.
 * Dynamically wraps external MCP server tools for use by the LLM agent.
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
import { getAllMCPServers } from '../services/mcp/manager.js';
export const MCP_TOOL_NAME = 'mcp';
const inputSchema = z.object({
    server: z.string().describe('MCP server name'),
    tool: z.string().describe('Tool name on the MCP server'),
    arguments: z.record(z.unknown()).describe('Tool arguments'),
}).passthrough();
/** Create a wrapped MCP tool instance for a specific MCP server tool */
export function createMCPTool(serverName, toolName, toolDescription, toolInputSchema) {
    return buildTool({
        name: `mcp__${serverName}__${toolName}`,
        mcpInfo: { serverName, toolName },
        searchHint: `MCP ${serverName} ${toolName}`,
        inputSchema,
        description() {
            return toolDescription;
        },
        userFacingName() {
            return `${serverName}:${toolName}`;
        },
        isConcurrencySafe() {
            return true;
        },
        async checkPermissions(_input, _context) {
            return { behavior: 'passthrough' };
        },
        async call(input, _context) {
            try {
                const servers = getAllMCPServers();
                const server = servers.get(serverName);
                if (!server || !server.connected) {
                    return {
                        data: '',
                        content: `MCP server "${serverName}" is not connected`,
                        isError: true,
                        title: `MCP Error: ${serverName}`,
                    };
                }
                // Dispatch to the MCP server
                const result = await server.callTool(toolName, input.arguments);
                const output = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
                const truncated = output.length > 100_000;
                return {
                    data: truncated ? output.slice(0, 100_000) + '\n... [truncated]' : output,
                    content: output,
                    truncated,
                    title: `MCP ${serverName}/${toolName}`,
                };
            }
            catch (err) {
                return {
                    data: '',
                    content: `MCP tool error: ${err.message}`,
                    isError: true,
                    title: `MCP Error: ${serverName}/${toolName}`,
                };
            }
        },
        async prompt() {
            return [
                `- MCP tool: \`${serverName}\` → \`${toolName}\`. ${toolDescription}`,
                '  This is an externally-provided tool. Use it as documented by the MCP server.',
            ].join('\n');
        },
    });
}
//# sourceMappingURL=MCPTool.js.map