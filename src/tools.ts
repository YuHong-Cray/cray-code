/**
 * tools.ts — Tool Registry for Cray Code
 *
 * Central registry that assembles the full tool pool including:
 * - Built-in tools (read, write, edit, bash, glob, grep, etc.)
 * - MCP-provided tools (dynamic, from connected MCP servers)
 * - Skill-linked tools (restricted tool sets for specific skills)
 *
 * Tool filtering by permission context and agent type is applied here.
 */

import type { ToolDef } from './Tool.js';
import { assembleToolPool, type AgentDefinitionInfo } from './Tool.js';
import type { ToolPermissionContext } from './types/permission.js';
import {
  BashTool,
  ReadTool,
  WriteTool,
  EditTool,
  GlobTool,
  GrepTool,
  WebFetchTool,
  WebSearchTool,
  SkillTool,
  AgentTool,
  TodoWriteTool,
  AskUserQuestionTool,
  EnterPlanModeTool,
  ExitPlanModeTool,
  NotebookReadTool,
  NotebookEditTool,
} from './tools/index.js';
import { getAllMCPWrappedTools } from './services/mcp/manager.js';

/** All built-in tools (always available base set) */
export function getAllBuiltinTools(): ToolDef<any, any>[] {
  return [
    ReadTool,
    WriteTool,
    EditTool,
    BashTool,
    GlobTool,
    GrepTool,
    WebFetchTool,
    WebSearchTool,
    SkillTool,
    AgentTool,
    TodoWriteTool,
    AskUserQuestionTool,
    EnterPlanModeTool,
    ExitPlanModeTool,
    NotebookReadTool,
    NotebookEditTool,
  ];
}

/**
 * Tools that sub-agents CANNOT use.
 * Prevents infinite recursion and mode confusion.
 */
export const ALL_AGENT_DISALLOWED_TOOLS = new Set([
  'agent',         // Prevent sub-agent nesting loops
  'task',           // Legacy alias
  'enter_plan_mode',
  'exit_plan_mode',
  'ask_user',
]);

/** Tools allowed for async (background) agents */
export const ASYNC_AGENT_ALLOWED_TOOLS = new Set([
  'read', 'glob', 'grep', 'web_fetch', 'web_search', 'bash',
  'write', 'edit',
]);

// ─── Tool pool memoization ────────────────────────────────────

let poolCacheKey = '';
let poolCacheResult: ToolDef<any, any>[] = [];

/**
 * Build the complete tool pool for a given context.
 * Result is memoized — only rebuilds when MCP tools change context changes.
 */
export function buildToolPool(
  permissionContext: ToolPermissionContext,
  agentDef?: AgentDefinitionInfo,
): ToolDef<any, any>[] {
  const builtinTools = getAllBuiltinTools();
  const mcpTools = getAllMCPWrappedTools();

  // Cache key from tool names + permission mode + agent type + allow/deny
  // rules. Including the rules means a skill's contextModifier (which mutates
  // alwaysAllow/alwaysDeny) forces a rebuild so denied tools leave the schema.
  const key = JSON.stringify({
    builtins: builtinTools.map((t) => t.name).sort(),
    mcp: mcpTools.map((t) => t.name).sort(),
    mode: permissionContext.mode,
    agent: agentDef?.name ?? '',
    allowed: agentDef?.allowedTools?.join(','),
    allowRules: permissionContext.alwaysAllowRules.map((r) => `${r.toolName}:${r.behavior}`).sort(),
    denyRules: permissionContext.alwaysDenyRules.map((r) => `${r.toolName}:${r.behavior}`).sort(),
  });

  if (key === poolCacheKey && poolCacheResult.length > 0) return poolCacheResult;

  let filteredBuiltins = builtinTools;

  if (agentDef?.allowedTools?.length) {
    filteredBuiltins = builtinTools.filter(
      (t) => agentDef.allowedTools.includes(t.name),
    );
  }

  filteredBuiltins = filteredBuiltins.filter(
    (t) => !ALL_AGENT_DISALLOWED_TOOLS.has(t.name),
  );

  const result = assembleToolPool({
    builtinTools: filteredBuiltins,
    mcpTools,
    permissionContext,
  });

  poolCacheKey = key;
  poolCacheResult = result;
  return result;
}

/** Invalidate tool pool cache (call after MCP server changes) */
export function invalidateToolPoolCache(): void {
  poolCacheKey = '';
  poolCacheResult = [];
}

/**
 * Build a minimal tool pool for async background agents.
 */
export function buildAsyncAgentToolPool(
  permissionContext: ToolPermissionContext,
): ToolDef<any, any>[] {
  const builtins = getAllBuiltinTools().filter((t) =>
    ASYNC_AGENT_ALLOWED_TOOLS.has(t.name),
  );
  const mcpTools = getAllMCPWrappedTools();

  return assembleToolPool({
    builtinTools: builtins,
    mcpTools,
    permissionContext,
  });
}
