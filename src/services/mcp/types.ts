/**
 * MCP type definitions for Cray Code.
 */

import type { ToolDef } from '../../Tool.js';

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'needs_config';

export interface MCPServerConfig {
  name: string;
  transport: 'stdio' | 'sse' | 'websocket' | 'http';
  command?: string;          // For stdio transport
  args?: string[];           // For stdio transport
  url?: string;              // For SSE/WS/HTTP transport
  env?: Record<string, string>;
  headers?: Record<string, string>;
  enabled?: boolean;
}

export interface MCPServerConnection {
  name: string;
  config: MCPServerConfig;
  state: ConnectionState;
  connected: boolean;
  tools: MCPToolInfo[];
  resources: MCPResourceInfo[];
  error?: string;

  /** Call a tool on this MCP server */
  callTool(name: string, args: Record<string, unknown>): Promise<string>;

  /** List available tools */
  listTools(): Promise<MCPToolInfo[]>;

  /** List available resources */
  listResources(): Promise<MCPResourceInfo[]>;

  /** Connect to the server */
  connect(): Promise<void>;

  /** Disconnect from the server */
  disconnect(): Promise<void>;
}

export interface MCPToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface MCPResourceInfo {
  uri: string;
  name: string;
  description?: string;
  mimeType?: string;
}

export type WrappedMCPTool = ToolDef<any, string> & {
  mcpInfo: {
    serverName: string;
    toolName: string;
  };
};
