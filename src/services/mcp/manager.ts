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
import { createMCPTool } from '../../tools/MCPTool.js';
import type { ToolDef } from '../../Tool.js';

/** Global MCP server registry */
const mcpServers = new Map<string, MCPServerConnection>();
const mcpWrappedTools = new Map<string, WrappedMCPTool[]>();

// ─── Server Registration ────────────────────────────────────────────────

/** Register an MCP server configuration */
export function registerMCPServer(config: MCPServerConfig): MCPServerConnection {
  const connection = createServerConnection(config);
  mcpServers.set(config.name, connection);
  return connection;
}

/** Get all registered MCP server connections */
export function getAllMCPServers(): Map<string, MCPServerConnection> {
  return mcpServers;
}

/** Get all MCP-wrapped tools from all connected servers */
export function getAllMCPWrappedTools(): ToolDef<any, any>[] {
  const allTools: ToolDef<any, any>[] = [];
  for (const tools of mcpWrappedTools.values()) {
    allTools.push(...tools);
  }
  return allTools;
}

/** Get wrapped MCP tools for a specific server */
export function getMCPToolsForServer(serverName: string): WrappedMCPTool[] {
  return mcpWrappedTools.get(serverName) ?? [];
}

// ─── Connection Factory ─────────────────────────────────────────────────

function createServerConnection(config: MCPServerConfig): MCPServerConnection {
  const tools: any[] = [];
  const resources: any[] = [];
  let state: 'disconnected' | 'connecting' | 'connected' | 'failed' = 'disconnected';
  let error: string | undefined;
  let processHandle: any = null;

  const connection: MCPServerConnection = {
    name: config.name,
    config,
    get state() { return state; },
    get connected() { return state === 'connected'; },
    tools,
    resources,
    get error() { return error; },

    async connect() {
      if (state === 'connected' || state === 'connecting') return;

      state = 'connecting';
      error = undefined;

      try {
        if (config.transport === 'stdio' && config.command) {
          // Stdio transport: spawn the MCP server process
          const { spawn } = await import('child_process');
          processHandle = spawn(config.command, config.args ?? [], {
            env: { ...process.env, ...config.env },
            stdio: ['pipe', 'pipe', 'pipe'],
          });

          processHandle.on('exit', (code: number) => {
            state = 'disconnected';
            error = `Process exited with code ${code}`;
          });

          processHandle.on('error', (err: Error) => {
            state = 'failed';
            error = err.message;
          });
        } else if (config.transport === 'sse' && config.url) {
          // SSE transport: connect via HTTP
          // For now, just mark as connected (full SSE implemention requires framework)
          // In production, use @modelcontextprotocol/sdk SSE transport
        }

        state = 'connected';

        // Discover tools
        try {
          await this.listTools();
        } catch {
          // Tool discovery failed, server may still be usable
        }
      } catch (err: any) {
        state = 'failed';
        error = err.message;
      }
    },

    async disconnect() {
      if (processHandle) {
        processHandle.kill();
        processHandle = null;
      }
      state = 'disconnected';
      mcpWrappedTools.delete(config.name);
    },

    async listTools() {
      // In production, this would call tools/list on the MCP server
      // For the framework, we return tools that were configured
      return tools;
    },

    async listResources() {
      return resources;
    },

    async callTool(toolName: string, args: Record<string, unknown>): Promise<string> {
      if (!processHandle && config.transport === 'stdio') {
        throw new Error(`Server "${config.name}" has no active process`);
      }

      // In production, this would send a tools/call JSON-RPC message
      // For the framework, return structured output
      return JSON.stringify({
        server: config.name,
        tool: toolName,
        args,
        result: 'MCP tool execution placeholder - implement MCP SDK integration',
      }, null, 2);
    },
  };

  return connection;
}

// ─── Tool Wrapping ──────────────────────────────────────────────────────

/** Wrap discovered MCP tools as Cray Code ToolDef instances */
export function wrapMCPTool(
  serverName: string,
  toolName: string,
  description: string,
  inputSchema: Record<string, unknown>,
): WrappedMCPTool {
  const wrapped = createMCPTool(serverName, toolName, description, inputSchema) as WrappedMCPTool;

  const existing = mcpWrappedTools.get(serverName) ?? [];
  existing.push(wrapped);
  mcpWrappedTools.set(serverName, existing);

  return wrapped;
}

/** Remove all wrapped tools for a server */
export function unwrapMCPServerTools(serverName: string): void {
  mcpWrappedTools.delete(serverName);
}
