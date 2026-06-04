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
import { type AgentDefinitionInfo } from './Tool.js';
import type { ToolPermissionContext } from './types/permission.js';
/** All built-in tools (always available base set) */
export declare function getAllBuiltinTools(): ToolDef<any, any>[];
/**
 * Tools that sub-agents CANNOT use.
 * Prevents infinite recursion and mode confusion.
 */
export declare const ALL_AGENT_DISALLOWED_TOOLS: Set<string>;
/** Tools allowed for async (background) agents */
export declare const ASYNC_AGENT_ALLOWED_TOOLS: Set<string>;
/**
 * Build the complete tool pool for a given context.
 * Result is memoized — only rebuilds when MCP tools change context changes.
 */
export declare function buildToolPool(permissionContext: ToolPermissionContext, agentDef?: AgentDefinitionInfo): ToolDef<any, any>[];
/** Invalidate tool pool cache (call after MCP server changes) */
export declare function invalidateToolPoolCache(): void;
/**
 * Build a minimal tool pool for async background agents.
 */
export declare function buildAsyncAgentToolPool(permissionContext: ToolPermissionContext): ToolDef<any, any>[];
//# sourceMappingURL=tools.d.ts.map