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
import type { ToolDef, ToolUseContext, MCPClientInfo, SkillInfo, AgentDefinitionInfo } from './Tool.js';
import type { Message, ContentBlock } from './types/message.js';
import type { PermissionMode, ToolPermissionContext } from './types/permission.js';
import { getDefaultPermissionContext } from './types/permission.js';
import type { AppState } from './state/AppState.js';
import { initAppState, getStore, setAppState } from './state/AppState.js';
import { buildContext } from './context.js';
import { getCurrentSessionId, setCurrentSessionId, flushSessionStorage, loadSession, saveLastSession, getLastSessionForCwd } from './services/sessionStorage.js';
import { buildToolPool, buildAsyncAgentToolPool, getAllBuiltinTools, invalidateToolPoolCache } from './tools.js';
import { getAllMCPServers, registerMCPServer, getAllMCPWrappedTools } from './services/mcp/manager.js';
import type { MCPServerConfig } from './services/mcp/types.js';
import { getBundledSkills } from './skills/bundledSkills.js';
import { loadDiskSkills } from './skills/loadSkillsDir.js';
import { getPluginSkills, getPluginMCPServers, getPluginCommands, executeSessionStartHooks, executeSessionEndHooks, loadAllPlugins } from './plugins/registry.js';
import { getAllCommands, getCommand, type CommandResult } from './commands/registry.js';
import { query } from './query.js';
import { compact as compactMessages, type CompactResult } from './services/compact.js';
import { runCleanup } from './services/cleanup.js';
import { WELCOME_MESSAGE } from './branding/logo.js';
import { CRAY_THEME } from './branding/theme.js';

// ─── CrayCode Options ────────────────────────────────────────────────────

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

// ─── CrayCode Events ────────────────────────────────────────────────────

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

export class CrayCode extends EventEmitter {
  private options: Required<CrayCodeOptions>;
  private initialized = false;
  /** @internal — exposed for React/Ink renderer to access tool context */
  public toolContext!: ToolUseContext;

  constructor(options: CrayCodeOptions = {}) {
    super();

    this.options = {
      cwd: options.cwd ?? process.cwd(),
      provider: options.provider ?? 'deepseek',
      model: options.model ?? process.env.CRAY_MODEL ?? 'deepseek-v4-flash',
      apiKey: options.apiKey ?? process.env.CRAY_API_KEY ?? '',
      baseUrl: options.baseUrl ?? '',
      permissionMode: options.permissionMode ?? 'default',
      maxTurns: options.maxTurns ?? 200,
      verbose: options.verbose ?? false,
      mcpServers: options.mcpServers ?? [],
      skillDirs: options.skillDirs ?? [],
      resumeSessionId: options.resumeSessionId ?? '',
    };
  }

  // ─── Initialization ─────────────────────────────────────────────────

  /** Initialize Cray Code. Must be called before processMessage(). */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    this.log('Initializing Cray Code...');

    // 1. Initialize state
    initAppState(this.options.cwd);

    // Record session ID for persistence
    const state = getStore().getState();
    const sessionId = state.sessionId;
    setCurrentSessionId(sessionId);
    this.log(`Session ID: ${sessionId}`);

    // Always try to load last session from this directory (automatic continuation)
    let sessionToResume = this.options.resumeSessionId;
    if (!sessionToResume && this.options.cwd) {
      try {
        const lastId = await getLastSessionForCwd(this.options.cwd);
        if (lastId) {
          sessionToResume = lastId;
          this.log(`Continuing last session: ${lastId}`);
        }
      } catch { /* no last session */ }
    }

    // If resuming, load previous messages AND reuse the same session ID
    // so that subsequent messages continue in the same .jsonl file.
    if (sessionToResume) {
      try {
        const resumed = await loadSession(this.options.cwd, sessionToResume);
        if (resumed.length > 0) {
          setAppState((prev) => ({
            ...prev,
            messages: resumed,
            sessionId: sessionToResume,
          }));
          setCurrentSessionId(sessionToResume);
          this.log(`Resumed session: ${sessionToResume} (${resumed.length} messages)`);
        }
      } catch (err: any) {
        this.log(`Resume failed: ${err.message}`);
      }
    }

    // 2. Build context
    this.toolContext = await buildContext({
      cwd: this.options.cwd,
      settings: {
        provider: this.options.provider,
        model: this.options.model,
        apiKey: this.options.apiKey,
        baseUrl: this.options.baseUrl,
        permissionMode: this.options.permissionMode,
        maxTurns: this.options.maxTurns,
        verbose: this.options.verbose,
      },
    });

    // If we resumed a session, inject the loaded messages into the tool
    // context so query.ts sees them in historyToConversation().  Without
    // this, the LLM receives an empty conversation even though appState
    // holds the correct message list.
    if (sessionToResume) {
      const loaded = getStore().getState().messages;
      if (loaded.length > 0) {
        this.toolContext.messages = loaded;
      }
    }

    // 3. Configure permission context
    const permContext = getDefaultPermissionContext();
    permContext.mode = this.options.permissionMode;
    setAppState((prev) => ({
      ...prev,
      permissionContext: permContext,
    }));

    // 4. Load plugins (discover + register before loading plugin skills)
    await loadAllPlugins(this.options.cwd);

    // 5. Load skills
    const bundledSkills = getBundledSkills();
    const diskSkills = await loadDiskSkills(this.options.cwd);
    const pluginSkills = getPluginSkills();
    const allSkills = [...bundledSkills, ...diskSkills, ...pluginSkills];

    setAppState((prev) => ({
      ...prev,
      skills: allSkills,
      availableSkills: allSkills,
    }));

    this.log(`Loaded ${allSkills.length} skills (${bundledSkills.length} bundled, ${diskSkills.length} disk, ${pluginSkills.length} plugin)`);

    // 6. Initialize MCP servers
    for (const config of this.options.mcpServers) {
      if (config.enabled !== false) {
        try {
          const connection = registerMCPServer(config);
          await connection.connect();
          this.emit('mcpConnect', config.name);
          this.log(`MCP server connected: ${config.name}`);
        } catch (err: any) {
          this.emit('error', new Error(`MCP connect failed: ${config.name} — ${err.message}`));
        }
      }
    }

    // Plugin MCP servers
    for (const [name, config] of getPluginMCPServers()) {
      try {
        const connection = registerMCPServer(config);
        await connection.connect();
        this.log(`Plugin MCP server connected: ${name}`);
      } catch {
        // Plugin MCP failures are non-fatal
      }
    }

    // 7. Execute plugin session start hooks
    await executeSessionStartHooks();

    // 8. Build initial tool pool
    const toolPool = buildToolPool(permContext);
    setAppState((prev) => ({ ...prev, toolPool }));

    this.initialized = true;
    this.emit('ready');
    this.log(`Cray Code ready. ${toolPool.length} tools available.`);
  }

  // ─── Message Processing ─────────────────────────────────────────────

  /** Process a user message and return the agent's response. */
  async processMessage(
    userInput: string,
    options?: {
      systemPrompt?: string;
      isSubAgent?: boolean;
      allowedTools?: string[];
      /** Pre-built content blocks (for file/image attachments) */
      userContent?: string | ContentBlock[];
    },
  ): Promise<{
    messages: Message[];
    finalResponse: string;
    toolCalls: number;
    tokensUsed: number;
    duration: number;
  }> {
    if (!this.initialized) {
      throw new Error('CrayCode not initialized. Call initialize() first.');
    }

    const startTime = Date.now();

    this.log(`Processing: "${userInput.slice(0, 100)}..."`);

    // Update tool context with latest state
    this.refreshToolContext();

    // Collect events from async generator query
    const messages: Message[] = [];
    for await (const event of query({
      prompt: userInput,
      context: this.toolContext,
      systemPrompt: options?.systemPrompt,
      model: this.options.model,
      allowedTools: options?.allowedTools,
      isSubAgent: options?.isSubAgent ?? false,
      maxTurns: this.options.maxTurns,
      accumulated: true,
      userContent: options?.userContent,
    })) {
      if (event.type === 'done') {
        messages.push(...event.messages);
      }
    }

    // Extract final text response
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
    const finalResponse = lastAssistant
      ? lastAssistant.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n')
      : '';

    // Count tool calls
    const toolCalls = messages.reduce((count, m) => {
      if (m.role === 'assistant') {
        return count + m.content.filter((c) => c.type === 'tool_use').length;
      }
      return count;
    }, 0);

    const duration = Date.now() - startTime;

    this.log(`Completed in ${duration}ms, ${toolCalls} tool calls, ${messages.length} messages`);

    // Auto-cleanup temp files after task completes
    try {
      const cleaned = runCleanup({ cleanPastedImages: true });
      if (cleaned.deletedCount > 0) {
        this.log(`Cleanup: removed ${cleaned.deletedCount} temp files (${(cleaned.freedBytes / 1024).toFixed(1)}KB)`);
      }
    } catch { /* non-fatal */ }

    return {
      messages,
      finalResponse,
      toolCalls,
      tokensUsed: 0, // Tracked by API service in production
      duration,
    };
  }

  // ─── Command Execution ──────────────────────────────────────────────

  /** Execute a slash command (e.g., /help, /model, /config). */
  async executeCommand(input: string): Promise<CommandResult> {
    // Match /command-name (supports hyphens, underscores, alphanumeric).
    // Using \S+ captures the full command token including hyphens.
    const match = input.match(/^\/(\S+)\s*(.*)/);
    if (!match) {
      return { success: false, message: 'Not a command. Use /help for available commands.' };
    }

    const [, commandName, argsString] = match;
    const cmd = getCommand(commandName);

    if (!cmd) {
      return { success: false, message: `Unknown command: /${commandName}. Type /help for available commands.` };
    }

    const args = argsString ? argsString.trim().split(/\s+/) : [];

    try {
      return await cmd.execute(args, {
        cwd: this.options.cwd,
        settings: {
          model: this.options.model,
          provider: this.options.provider,
          apiKey: this.options.apiKey,
          baseUrl: this.options.baseUrl,
          permissionMode: this.options.permissionMode,
          maxTurns: this.options.maxTurns,
          verbose: this.options.verbose,
        },
        logDebug: (msg: string) => this.log(msg),
        // Pass a reference to the toolContext so /clear and /resume can
        // modify the query loop's active message list.
        _toolContext: this.toolContext as any,
      });
    } catch (err: any) {
      this.log(`Command /${commandName} failed: ${err.message}`);
      return { success: false, message: `Command failed: ${err.message}` };
    }
  }

  // ─── Context Compaction ──────────────────────────────────────────────

  /** Compact conversation context: summarize old turns, keep the last N intact. */
  compact(options?: { keepLastTurns?: number }): CompactResult {
    const state = getStore().getState();
    const msgs = this.toolContext.messages.length > 0
      ? this.toolContext.messages
      : state.messages;

    if (msgs.length === 0) {
      return { messages: [], removedCount: 0, keptCount: 0, summaryText: '', estimatedTokensSaved: 0 };
    }

    const result = compactMessages(msgs, {
      keepLastTurns: options?.keepLastTurns ?? 3,
    });

    this.log(`Compacted: ${result.removedCount} msgs → ${result.keptCount} kept, saved ~${result.estimatedTokensSaved} tokens`);

    // Update the tool context messages to the compacted set
    this.toolContext.messages = result.messages;

    // Also update the app state
    setAppState((prev) => ({ ...prev, messages: result.messages }));

    return result;
  }

  // ─── MCP Management ─────────────────────────────────────────────────

  /** Add an MCP server dynamically */
  async addMCPServer(config: MCPServerConfig): Promise<void> {
    const connection = registerMCPServer(config);
    await connection.connect();
    this.refreshToolPool();
    this.emit('mcpConnect', config.name);
    this.log(`MCP server added: ${config.name}`);
  }

  /** Remove an MCP server */
  async removeMCPServer(serverName: string): Promise<void> {
    const servers = getAllMCPServers();
    const server = servers.get(serverName);
    if (server) {
      await server.disconnect();
      servers.delete(serverName);
      this.refreshToolPool();
      this.emit('mcpDisconnect', serverName);
      this.log(`MCP server removed: ${serverName}`);
    }
  }

  // ─── Status ─────────────────────────────────────────────────────────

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
  } {
    const state = getStore().getState();
    return {
      initialized: this.initialized,
      cwd: this.options.cwd,
      model: this.options.model,
      permissionMode: this.options.permissionMode,
      toolCount: state.toolPool.length,
      skillCount: state.skills.length,
      mcpServerCount: getAllMCPServers().size,
      pluginCount: 0, // Updated when plugins loaded
      messages: state.messages.length,
    };
  }

  /** Display welcome message in the terminal */
  getWelcomeMessage(): string {
    return WELCOME_MESSAGE;
  }

  // ─── Cleanup ────────────────────────────────────────────────────────

  private _shuttingDown = false;

  /** Gracefully shut down Cray Code */
  async shutdown(): Promise<void> {
    // Guard against double-shutdown (SIGINT handler + finally block)
    if (this._shuttingDown) return;
    this._shuttingDown = true;

    this.log('Shutting down Cray Code...');

    // Flush all pending message writes first
    await flushSessionStorage();

    // Save last session pointer for --continue (after messages are flushed)
    try {
      const state = getStore().getState();
      const sessionId = state.sessionId || getCurrentSessionId();
      if (sessionId && state.messages.length > 0) {
        await saveLastSession({
          sessionId,
          cwd: this.options.cwd || process.cwd(),
          updatedAt: new Date().toISOString(),
        });
        this.log(`Session saved: ${sessionId} (${state.messages.length} messages)`);
      }
    } catch { /* non-fatal */ }

    // Clean up temp files (pasted images, etc.)
    try {
      const { cleanAllPastedImages } = await import('./services/cleanup.js');
      const cleaned = cleanAllPastedImages();
      if (cleaned.deletedCount > 0) {
        this.log(`Cleaned ${cleaned.deletedCount} pasted temp images`);
      }
    } catch { /* non-fatal */ }

    // Disconnect all MCP servers
    for (const [name, server] of getAllMCPServers()) {
      try {
        await server.disconnect();
        this.log(`Disconnected MCP: ${name}`);
      } catch {
        // Force disconnect
      }
    }

    // Execute plugin end hooks
    await executeSessionEndHooks();

    this.emit('shutdown');
    this.removeAllListeners();
    this.initialized = false;
    this.log('Cray Code shutdown complete.');
  }

  // ─── Private Helpers ────────────────────────────────────────────────

  /** Refresh the tool context with current state */
  private refreshToolContext(): void {
    const state = getStore().getState();

    this.toolContext = {
      ...this.toolContext,
      permissionContext: state.permissionContext,
      mcpClients: state.mcpClients,
      availableSkills: state.availableSkills,
      agentDefinitions: state.agentDefinitions,
      messages: state.messages,
    };
  }

  /** Rebuild tool pool after MCP/server changes */
  private refreshToolPool(): void {
    const state = getStore().getState();
    invalidateToolPoolCache();
    const toolPool = buildToolPool(state.permissionContext);
    setAppState((prev) => ({ ...prev, toolPool }));
  }

  /** Debug logging */
  private log(message: string): void {
    if (this.options.verbose) {
      console.log(`[Cray] ${message}`);
    }
  }
}

// ─── Default Export ──────────────────────────────────────────────────────

export default CrayCode;
