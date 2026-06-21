/**
 * Tool.ts — Core Tool Abstraction for Cray Code
 *
 * Every tool in Cray Code follows the same interface, making them uniformly
 * usable by LLMs. This is the central design pattern inherited from Claude Code.
 *
 * Key design principles:
 * 1. Unified interface — all tools (files, shell, MCP, agent, skill) conform
 * 2. Schema-driven — Zod schemas for input validation + JSON Schema for LLM
 * 3. Permission-aware — every tool declares its permission requirements
 * 4. Progress-reporting — long-running tools can stream progress
 * 5. Composable — tools can be wrapped (MCPTool wraps external tools)
 */

import type { z } from 'zod';
import type { Message, ToolUseContent, ToolResultContent } from './types/message.js';
import type { PermissionResult, ToolPermissionContext } from './types/permission.js';
import type { ToolProgressData } from './types/tool.js';

// ─── Tool Context ────────────────────────────────────────────────────────

/**
 * Context provided to every tool invocation.
 * Contains everything a tool needs to execute: state, permissions, I/O.
 */
export interface ToolUseContext {
  /** Working directory for filesystem operations */
  cwd: string;

  /** Current permission mode and rules */
  permissionContext: ToolPermissionContext;

  /** Abort signal for cancellation */
  abortSignal: AbortSignal;

  /** Available MCP server connections */
  mcpClients: Map<string, MCPClientInfo>;

  /** Available skills */
  availableSkills: SkillInfo[];

  /** Available agent definitions */
  agentDefinitions: AgentDefinitionInfo[];

  /** System prompt for context awareness */
  systemPromptParts: string[];

  /** Current message history */
  messages: Message[];

  /** Current model configuration */
  modelConfig: ModelConfig;

  /** Whether plan mode is active. In plan mode, write/execute tools are restricted. */
  planMode?: boolean;

  /** Write a progress message to the output */
  writeProgress(data: ToolProgressData): void;

  /** Log a message for debugging */
  logDebug(message: string): void;
}

export interface MCPClientInfo {
  serverName: string;
  tools: MCPToolInfo[];
  resources: MCPResourceInfo[];
  connected: boolean;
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

export interface SkillInfo {
  /** Skill name (e.g., 'code-review', 'brainstorming') */
  name: string;
  /** Human-readable description */
  description: string;
  /** When the model should consider using this skill (injected into system prompt) */
  whenToUse?: string;
  /** The full SKILL.md body content (after frontmatter parsing) */
  content?: string;
  /** Optional base directory for skill reference files */
  baseDir?: string;
  /** Tools this skill is restricted to (empty = all tools) */
  allowedTools?: string[];
  /** Model override for this skill */
  model?: string;
  /** Execution context: 'inline' injects content into conversation, 'fork' spawns a sub-agent */
  context?: 'inline' | 'fork';
  /** Whether the user can invoke this skill via /name */
  userInvocable?: boolean;
  /** Whether the model is blocked from invoking this skill */
  disableModelInvocation?: boolean;
  /** Hint shown next to the command in help listings */
  argumentHint?: string;
  /** Argument names for ${arg} substitution in skill content */
  argNames?: string[];
  /** Source of the skill (bundled, disk, plugin) */
  source?: 'bundled' | 'disk' | 'plugin';
}

export interface AgentDefinitionInfo {
  name: string;
  description: string;
  allowedTools: string[];
  model?: string;
}

export interface ModelConfig {
  provider: string;
  model: string;
  maxTokens: number;
  thinkingEnabled: boolean;
  apiKey: string;
  baseUrl: string;
}

// ─── Tool Result Types ────────────────────────────────────────────────────

export interface ToolResult<T = unknown> {
  /** Core result data */
  data: T;

  /** Optional string representation for the LLM */
  content?: string;

  /** Whether an error occurred */
  isError?: boolean;

  /** If the result was truncated */
  truncated?: boolean;

  /** Title for display */
  title?: string;

  /** Rendered UI content */
  render?: ToolResultRender;

  /**
   * New messages to inject into the conversation.
   * SkillTool uses this to inject skill content; AgentTool uses this for
   * sub-agent results that should persist in the conversation.
   */
  newMessages?: Message[];

  /**
   * Modify the tool-use context for subsequent turns.
   * SkillTool uses this to restrict allowed tools and apply model overrides.
   */
  contextModifier?(ctx: ToolUseContext): ToolUseContext;
}

export interface ToolResultRender {
  type: 'text' | 'diff' | 'list' | 'card' | 'custom';
  content: string;
  language?: string;
}

// ─── Tool Definition ─────────────────────────────────────────────────────

/**
 * Abstract tool definition. Concrete tools extend this.
 *
 * Type parameters:
 * - Input: Zod schema type for the tool's input
 * - Output: The type of data the tool returns
 *
 * Matches Claude Code's Tool<Input, Output, Progress> pattern.
 */
export interface ToolDef<Input extends z.ZodTypeAny, Output = unknown> {
  /** Unique tool name (e.g., 'read', 'bash', 'agent') */
  name: string;

  /** Alternative names */
  aliases?: string[];

  /** Search hint for tool search */
  searchHint?: string;

  /** Zod schema for input validation */
  inputSchema: Input;

  /** JSON Schema version for LLM consumption */
  inputJSONSchema?: Record<string, unknown>;

  /** Zod schema for output validation */
  outputSchema?: z.ZodTypeAny;

  /** Human-readable description */
  description(input: z.infer<Input>): string | Promise<string>;

  /**
   * System prompt addition describing this tool's usage.
   * Called during system prompt assembly to inject tool-specific guidance.
   * Receives tool context for dynamic prompt generation (e.g., available agents).
   */
  prompt?(options?: {
    tools?: ToolDef<any, any>[];
    getToolPermissionContext?: () => ToolPermissionContext;
  }): string | Promise<string>;

  /** User-facing name for display. Accepts undefined for tools that don't need input. */
  userFacingName(input: Partial<z.infer<Input>> | undefined): string;

  /** Background color for the user-facing name (e.g., 'error' for destructive) */
  userFacingNameBackgroundColor?(
    input: Partial<z.infer<Input>> | undefined,
  ): string | undefined;

  /** Is this tool currently enabled? */
  isEnabled?(): boolean;

  /** Is this tool read-only? (no side effects) */
  isReadOnly?(input: z.infer<Input>): boolean;

  /** Is this tool safe for concurrent use? */
  isConcurrencySafe?(): boolean;

  /** Is this tool destructive? (triggers extra warning) */
  isDestructive?(input: z.infer<Input>): boolean;

  /**
   * Transparent wrappers (e.g. SkillTool) delegate all rendering to their
   * content. The wrapper itself shows nothing in the tool call UI.
   */
  isTransparentWrapper?(): boolean;

  /**
   * Returns whether this tool use is a search or read operation that should be
   * collapsed into a condensed display in the UI (e.g. glob, grep, read, ls).
   */
  isSearchOrReadCommand?(input: z.infer<Input>): {
    isSearch: boolean;
    isRead: boolean;
    isList?: boolean;
  };

  /** Maximum result size in characters before truncation */
  maxResultSizeChars?: number;

  /** Core execution function */
  call(
    input: z.infer<Input>,
    context: ToolUseContext,
  ): Promise<ToolResult<Output>>;

  /** Permission check - called before execution */
  checkPermissions?(
    input: z.infer<Input>,
    context: ToolUseContext,
  ): Promise<PermissionResult>;

  /** Validate input before execution (return true or error message) */
  validateInput?(
    input: z.infer<Input>,
    context: ToolUseContext,
  ): Promise<{ result: true } | { result: false; message: string }>;

  /** Render tool use message in UI (one-liner for display) */
  renderToolUseMessage?(
    input: Partial<z.infer<Input>>,
  ): string;

  /** Render tool result in UI */
  renderToolResultMessage?(
    result: ToolResult<Output>,
  ): string;

  /** Optional tag displayed after the tool use message (e.g., timeout, model info) */
  renderToolUseTag?(input: Partial<z.infer<Input>>): string | null;

  /** Compact summary of this tool use for collapsed views */
  getToolUseSummary?(input: Partial<z.infer<Input>> | undefined): string | null;

  /** Format result for the LLM as content blocks */
  mapToolResultToContentBlocks?(
    result: ToolResult<Output>,
    toolUseId: string,
  ): ToolResultContent[];

  /** MCP info for tools proxied through MCP */
  mcpInfo?: {
    serverName: string;
    toolName: string;
  };
}

// ─── Tool Builder ────────────────────────────────────────────────────────

/**
 * Build a tool from a definition. This is the standard factory function.
 * Wraps common logic: permission checks, input validation, result formatting.
 */
export function buildTool<Input extends z.ZodTypeAny, Output = unknown>(
  overrides: Partial<ToolDef<Input, Output>> & { name: string; inputSchema: Input },
): ToolDef<Input, Output> {
  const defaults: Partial<ToolDef<Input, Output>> = {
    maxResultSizeChars: 100_000,
    isEnabled: () => true,
    isConcurrencySafe: () => true,
    isReadOnly: () => false,
    isDestructive: () => false,
    aliases: [],
    async description(_input: z.infer<Input>) {
      return overrides.name;
    },
    userFacingName(_input: Partial<z.infer<Input>> | undefined) {
      return overrides.name;
    },
    isTransparentWrapper() {
      return false;
    },
    isSearchOrReadCommand() {
      return { isSearch: false, isRead: false };
    },
    async checkPermissions(): Promise<PermissionResult> {
      return { behavior: 'allow' };
    },
    getToolUseSummary(input: Partial<z.infer<Input>> | undefined) {
      return overrides.name;
    },
    mapToolResultToContentBlocks(result, toolUseId) {
      const content = result.content ?? JSON.stringify(result.data, null, 2);
      return [
        {
          type: 'tool_result' as const,
          tool_use_id: toolUseId,
          content,
          is_error: result.isError,
        },
      ];
    },
    renderToolUseMessage(input: Partial<z.infer<Input>>) {
      return overrides.name;
    },
    renderToolResultMessage(result) {
      if (result.isError) return `Error: ${result.content}`;
      if (result.truncated) return `${result.content}\n... [truncated]`;
      return result.content ?? 'Done.';
    },
    renderToolUseTag() {
      return null;
    },
  };

  return { ...defaults, ...overrides } as ToolDef<Input, Output>;
}

// ─── Tool Matching ───────────────────────────────────────────────────────

/** Check if a tool name matches the given name or aliases */
export function toolMatchesName(tool: ToolDef<any, any>, name: string): boolean {
  if (tool.name === name) return true;
  return tool.aliases?.includes(name) ?? false;
}

/** Find a tool by name in a tool collection */
export function findTool(
  tools: ToolDef<any, any>[],
  name: string,
): ToolDef<any, any> | undefined {
  return tools.find((t) => toolMatchesName(t, name));
}

// ─── Tool Pool Assembly ──────────────────────────────────────────────────

export interface AssembleToolPoolInput {
  builtinTools: ToolDef<any, any>[];
  mcpTools: ToolDef<any, any>[];
  permissionContext: ToolPermissionContext;
}

/**
 * Assemble the final tool pool from built-in tools + MCP tools.
 * Built-in tools take precedence; MCP tools fill gaps.
 * Permission rules filter the final result.
 */
export function assembleToolPool(input: AssembleToolPoolInput): ToolDef<any, any>[] {
  const { builtinTools, mcpTools, permissionContext } = input;

  const builtinNames = new Set(builtinTools.map((t) => t.name));
  const filteredMCP = mcpTools.filter((t) => !builtinNames.has(t.name));

  let pool = [...builtinTools, ...filteredMCP];

  // Apply deny rules
  const denyNames = new Set(
    permissionContext.alwaysDenyRules
      .filter((r) => r.behavior === 'deny')
      .map((r) => r.toolName),
  );

  pool = pool.filter((t) => !denyNames.has(t.name));
  pool = pool.filter((t) => t.isEnabled?.() ?? true);

  return pool;
}
