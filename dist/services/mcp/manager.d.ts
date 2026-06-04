/**
 * MCP Connection Manager for Cray Code
 *
 * Manages MCP server connections lifecycle:
 * - Registration, connection, disconnection
 * - Tool discovery and wrapping
 * - Resource discovery
 * - Error handling and reconnection
 */
import type { MCPServerConnection, MCPServerConfig, WrappedMCPTool } from './types.js';
import type { ToolDef } from '../../Tool.js';
/** Register an MCP server configuration */
export declare function registerMCPServer(config: MCPServerConfig): MCPServerConnection;
/** Get all registered MCP server connections */
export declare function getAllMCPServers(): Map<string, MCPServerConnection>;
/** Get all MCP-wrapped tools from all connected servers */
export declare function getAllMCPWrappedTools(): ToolDef<any, any>[];
/** Get wrapped MCP tools for a specific server */
export declare function getMCPToolsForServer(serverName: string): WrappedMCPTool[];
/** Wrap discovered MCP tools as Cray Code ToolDef instances */
export declare function wrapMCPTool(serverName: string, toolName: string, description: string, inputSchema: Record<string, unknown>): WrappedMCPTool;
/** Remove all wrapped tools for a server */
export declare function unwrapMCPServerTools(serverName: string): void;
//# sourceMappingURL=manager.d.ts.map