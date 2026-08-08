/**
 * CrayCode — Main orchestrator class.
 *
 * This is the primary public API for Cray Code. It ties together:
 * - Tool system (built-in + MCP + skill-linked)
 * - Query engine (agent loop)
 * - State management
 * - Skill system
 * - Plugin system
 * - Command system
 *
 * Usage:
 *   const cray = new CrayCode({ cwd: process.cwd() });
 *   await cray.initialize();
 *   const result = await cray.processMessage("Review this code");
 */
import { EventEmitter } from 'events';
import type { ToolUseContext } from './Tool.js';
import type { Message, ContentBlock } from './types/message.js';
import type { PermissionMode } from './types/permission.js';
import type { MCPServerConfig } from './services/mcp/types.js';
import { type CommandResult } from './commands/registry.js';
import { type CompactResult } from './services/compact.js';
export interface CrayCodeOptions {
    /** Working directory */
    cwd?: string;
    /** LLM provider (openai|ollama|openrouter|deepseek|custom) */
    provider?: string;
    /** Model to use */
    model?: string;
    /** API key for the provider */
    apiKey?: string;
    /** Custom API base URL */
    baseUrl?: string;
    /** Permission mode */
    permissionMode?: PermissionMode;
    /** Max agent loop turns */
    maxTurns?: number;
    /** Enable verbose debug logging */
    verbose?: boolean;
    /** MCP server configurations */
    mcpServers?: MCPServerConfig[];
    /** Additional skill directories */
    skillDirs?: string[];
    /** Resume a previous session by session ID */
    resumeSessionId?: string;
}
export interface CrayCodeEvents {
    'message': (message: Message) => void;
    'toolCall': (toolName: string, input: unknown) => void;
    'toolResult': (toolName: string, result: unknown) => void;
    'agentStart': (agentId: string, description: string) => void;
    'agentEnd': (agentId: string, status: string) => void;
    'mcpConnect': (serverName: string) => void;
    'mcpDisconnect': (serverName: string) => void;
    'error': (error: Error) => void;
    'ready': () => void;
    'shutdown': () => void;
}
export declare class CrayCode extends EventEmitter {
    private options;
    private initialized;
    /** @internal — exposed for React/Ink renderer to access tool context */
    toolContext: ToolUseContext;
    constructor(options?: CrayCodeOptions);
    /** Initialize Cray Code. Must be called before processMessage(). */
    initialize(): Promise<void>;
    /** Process a user message and return the agent's response. */
    processMessage(userInput: string, options?: {
        systemPrompt?: string;
        isSubAgent?: boolean;
        allowedTools?: string[];
        /** Pre-built content blocks (for file/image attachments) */
        userContent?: string | ContentBlock[];
    }): Promise<{
        messages: Message[];
        finalResponse: string;
        toolCalls: number;
        tokensUsed: number;
        duration: number;
    }>;
    /** Execute a slash command (e.g., /help, /model, /config). */
    executeCommand(input: string): Promise<CommandResult>;
    /** Compact conversation context: summarize old turns, keep the last N intact. */
    compact(options?: {
        keepLastTurns?: number;
    }): CompactResult;
    /** Add an MCP server dynamically */
    addMCPServer(config: MCPServerConfig): Promise<void>;
    /** Remove an MCP server */
    removeMCPServer(serverName: string): Promise<void>;
    /** Get current framework status summary */
    getStatus(): {
        initialized: boolean;
        cwd: string;
        model: string;
        permissionMode: string;
        toolCount: number;
        skillCount: number;
        mcpServerCount: number;
        pluginCount: number;
        messages: number;
    };
    /** Display welcome message in the terminal */
    getWelcomeMessage(): string;
    private _shuttingDown;
    /** Gracefully shut down Cray Code */
    shutdown(): Promise<void>;
    /** Refresh the tool context with current state */
    private refreshToolContext;
    /** Rebuild tool pool after MCP/server changes */
    private refreshToolPool;
    /** Debug logging */
    private log;
}
export default CrayCode;
//# sourceMappingURL=cray.d.ts.map