/**
 * Permission Engine — mirrors Claude Code's utils/permissions/permissions.ts.
 *
 * Core function: hasPermissionsToUseTool()
 * Full pipeline: tool-level deny → tool-level ask → tool.checkPermissions →
 *               safety checks → mode bypass → tool-level allow → convert passthrough→ask
 *
 * Post-processing: dontAsk mode, acceptEdits fast-path, headless auto-deny.
 */

import type { ToolDef } from '../Tool.js';
import type {
  PermissionResult,
  PermissionRule,
  ToolPermissionContext,
  PermissionBehavior,
  PermissionSuggestion,
  PermissionMode,
} from '../types/permission.js';

// ═════════════════════════════════════════════════════════════════════
//  MAIN ENTRY POINT
// ═════════════════════════════════════════════════════════════════════

export async function hasPermissionsToUseTool(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): Promise<PermissionResult> {
  const inner = await hasPermissionsToUseToolInner(tool, input, context);
  return postProcess(inner, context);
}

// ═════════════════════════════════════════════════════════════════════
//  STEP 1: Check tool-level deny
// ═════════════════════════════════════════════════════════════════════

function hasPermissionsToUseToolInner(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): Promise<PermissionResult> {
  return checkDenyRules(tool, input, context);
}

async function checkDenyRules(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): Promise<PermissionResult> {
  // 1a. Entire tool denied by rule
  const denyRule = getDenyRuleForTool(tool.name, context.alwaysDenyRules);
  if (denyRule) {
    return {
      behavior: 'deny',
      message: `Tool "${tool.name}" is permanently denied by rule.`,
      decisionReason: { type: 'rule', message: `Denied by rule from ${denyRule.source ?? 'settings'}` },
    };
  }

  // 1b. Content-specific deny: check if input matches a deny pattern
  const contentDeny = matchContentRule(tool.name, input, context.alwaysDenyRules, 'deny');
  if (contentDeny) {
    return {
      behavior: 'deny',
      message: `This specific ${tool.name} operation matches a deny rule.`,
      decisionReason: { type: 'rule', message: contentDeny.message },
    };
  }

  return checkAskRules(tool, input, context);
}

// ═════════════════════════════════════════════════════════════════════
//  STEP 2: Tool-level ask rules
// ═════════════════════════════════════════════════════════════════════

async function checkAskRules(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): Promise<PermissionResult> {
  // 2a. Entire tool always ask
  const askRule = context.alwaysAskRules.find((r) => r.toolName === tool.name && !r.pattern);
  if (askRule) {
    return {
      behavior: 'ask',
      message: `Tool "${tool.name}" requires explicit confirmation.`,
      decisionReason: { type: 'rule', message: `Always-ask rule from ${askRule.source ?? 'settings'}` },
      suggestions: buildSuggestions(tool.name, input),
    };
  }

  // 2b. Content-specific ask rule
  const contentAsk = matchContentRule(tool.name, input, context.alwaysAskRules, 'ask');
  if (contentAsk) {
    return {
      behavior: 'ask',
      message: contentAsk.message,
      decisionReason: { type: 'contentAsk', message: contentAsk.message },
      suggestions: buildSuggestions(tool.name, input),
    };
  }

  // Continue to tool check
  return checkToolImpl(tool, input, context);
}

// ═════════════════════════════════════════════════════════════════════
//  STEP 3: Ask the tool implementation
// ═════════════════════════════════════════════════════════════════════

async function checkToolImpl(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): Promise<PermissionResult> {
  // 3a. Run tool.checkPermissions()
  let toolResult: PermissionResult;
  try {
    toolResult = tool.checkPermissions
      ? await tool.checkPermissions(input, { mode: context.mode } as any)
      : { behavior: 'passthrough', message: '' };
  } catch {
    toolResult = { behavior: 'ask', message: `Permission check failed for ${tool.name}.` };
  }

  // 3b. Tool denied — stop
  if (toolResult.behavior === 'deny') {
    return {
      ...toolResult,
      decisionReason: toolResult.decisionReason ?? { type: 'toolCheck', message: toolResult.message },
    };
  }

  // 3c. Requires user interaction — even bypass can't skip (but we still ask)
  const requiresInteraction = toolResult.requireExplicitUserApproval === true;
  if (requiresInteraction && toolResult.behavior === 'ask') {
    return {
      ...toolResult,
      behavior: 'ask',
      decisionReason: { type: 'requiresInteraction', message: 'This operation requires explicit user approval.' },
      suggestions: suggestionsForTool(tool, input, toolResult),
    };
  }

  // 3d. Content-specific ask from tool (survives even bypass)
  if (toolResult.behavior === 'ask' && toolResult.decisionReason?.type === 'contentAsk') {
    return {
      ...toolResult,
      behavior: 'ask',
      suggestions: suggestionsForTool(tool, input, toolResult),
    };
  }

  // 3e. Safety checks are always ask (even in bypass mode)
  if (toolResult.decisionReason?.type === 'safetyCheck') {
    return {
      ...toolResult,
      behavior: 'ask',
      suggestions: suggestionsForTool(tool, input, toolResult),
    };
  }

  return checkModeBypass(tool, input, context, toolResult);
}

// ═════════════════════════════════════════════════════════════════════
//  STEP 4: Mode-based bypass
// ═════════════════════════════════════════════════════════════════════

async function checkModeBypass(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
  toolResult: PermissionResult,
): Promise<PermissionResult> {
  // 4a. bypass mode: everything allowed
  if (context.mode === 'bypass') {
    return { behavior: 'allow', decisionReason: { type: 'mode', message: 'Bypass mode' } };
  }

  // 4b. acceptEdits: auto-allow file edits, prompt for bash
  if (context.mode === 'acceptEdits') {
    const isEdit = ['write', 'create', 'edit', 'modify', 'replace'].includes(tool.name);
    if (isEdit) {
      return { behavior: 'allow', decisionReason: { type: 'mode', message: 'Accept edits mode' } };
    }
  }

  // 4c. plan mode: read-only only
  if (context.mode === 'plan') {
    if (tool.isReadOnly?.(input)) {
      return { behavior: 'allow', decisionReason: { type: 'mode', message: 'Plan mode (read-only)' } };
    }
    return {
      behavior: 'deny',
      message: `Cannot write/modify in plan mode. Exit plan mode first.`,
      decisionReason: { type: 'mode', message: 'Plan mode blocks writes' },
    };
  }

  // 4d. Entire tool allowed by rule
  const allowRule = context.alwaysAllowRules.find((r) => r.toolName === tool.name && !r.pattern);
  if (allowRule) {
    return { behavior: 'allow', decisionReason: { type: 'rule', message: `Allowed by rule from ${allowRule.source ?? 'settings'}` } };
  }

  // 4e. Content-specific allow rule
  const contentAllow = matchContentRule(tool.name, input, context.alwaysAllowRules, 'allow');
  if (contentAllow) {
    return { behavior: 'allow', decisionReason: { type: 'rule', message: contentAllow.message } };
  }

  // 4f. Tool itself says passthrough (no opinion) → convert to ask in default mode
  if (toolResult.behavior === 'passthrough' || toolResult.behavior === 'allow') {
    const isReadOnly = tool.isReadOnly?.(input) ?? false;
    if (isReadOnly && context.mode === 'default') {
      return { behavior: 'allow', decisionReason: { type: 'mode', message: 'Read-only tool in default mode' } };
    }
    return {
      behavior: 'ask',
      message: toolResult.message || `Allow ${tool.name}?`,
      decisionReason: toolResult.decisionReason ?? { type: 'mode', message: 'Default mode requires confirmation' },
      suggestions: suggestionsForTool(tool, input, toolResult),
    };
  }

  // 4g. Ask the user
  return {
    behavior: 'ask',
    message: toolResult.message || `Allow ${tool.name}?`,
    decisionReason: toolResult.decisionReason,
    suggestions: suggestionsForTool(tool, input, toolResult),
  };
}

// ═════════════════════════════════════════════════════════════════════
//  POST-PROCESSING
// ═════════════════════════════════════════════════════════════════════

function postProcess(
  result: PermissionResult,
  _context: ToolPermissionContext,
): PermissionResult {
  return result;
}

// ═════════════════════════════════════════════════════════════════════
//  HELPERS
// ═════════════════════════════════════════════════════════════════════

function getDenyRuleForTool(
  toolName: string,
  rules: PermissionRule[],
): PermissionRule | undefined {
  return rules.find((r) => r.toolName === toolName && !r.pattern);
}

function matchContentRule(
  toolName: string,
  input: Record<string, unknown>,
  rules: PermissionRule[],
  behavior: PermissionBehavior,
): { message: string } | null {
  for (const rule of rules) {
    if (rule.toolName !== toolName || !rule.pattern || rule.behavior !== behavior) continue;
    // Check if the pattern appears anywhere in the tool input
    const inputStr = JSON.stringify(input).toLowerCase();
    if (inputStr.includes(rule.pattern.toLowerCase())) {
      return { message: `"${rule.pattern}" matches a ${behavior} rule from ${rule.source ?? 'settings'}.` };
    }
  }
  return null;
}

function buildSuggestions(toolName: string, input: Record<string, unknown>): PermissionSuggestion[] {
  const suggestions: PermissionSuggestion[] = [
    { label: 'Yes', description: 'Allow this operation once', behavior: 'allow' },
    { label: "Yes, don't ask again for this tool", description: `Always allow ${toolName}`, behavior: 'allowAlways' },
    { label: 'No', description: 'Deny this operation', behavior: 'deny' },
  ];
  return suggestions;
}

function suggestionsForTool(
  tool: ToolDef<any, any>,
  input: Record<string, unknown>,
  _toolResult: PermissionResult,
): PermissionSuggestion[] {
  return buildSuggestions(tool.name, input);
}

// ═════════════════════════════════════════════════════════════════════
//  PERMISSION UPDATE PERSISTENCE
// ═════════════════════════════════════════════════════════════════════

import { loadConfig, saveConfig } from '../utils/configStore.js';

export function addPermissionRule(
  rule: PermissionRule,
  context: ToolPermissionContext,
): ToolPermissionContext {
  const updated = { ...context };
  switch (rule.behavior) {
    case 'allow':
      updated.alwaysAllowRules = [...context.alwaysAllowRules, rule];
      break;
    case 'deny':
      updated.alwaysDenyRules = [...context.alwaysDenyRules, rule];
      break;
    case 'ask':
      updated.alwaysAskRules = [...context.alwaysAskRules, rule];
      break;
  }
  return updated;
}

export function setPermissionMode(
  mode: PermissionMode,
  context: ToolPermissionContext,
): ToolPermissionContext {
  if (mode === 'plan' && context.mode !== 'plan') {
    return { ...context, mode, prePlanMode: context.mode };
  }
  if (mode !== 'plan' && context.mode === 'plan') {
    const restored = context.prePlanMode ?? 'default';
    return { ...context, mode, prePlanMode: undefined };
  }
  return { ...context, mode };
}

/**
 * Remove skill-scoped tool restrictions left over from a previous turn.
 * Skill rules are marked `source: 'skill'` and are meant to apply only while
 * the model follows that skill, so each new turn clears them before building
 * the tool pool. User/session/project rules are preserved.
 */
export function clearSkillScopedRules(context: ToolPermissionContext): void {
  context.alwaysAllowRules = context.alwaysAllowRules.filter((r) => r.source !== 'skill');
  context.alwaysDenyRules = context.alwaysDenyRules.filter((r) => r.source !== 'skill');
}
