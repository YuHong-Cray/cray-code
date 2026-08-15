/**
 * Permission types for Cray Code — mirrors Claude Code's permission system.
 *
 * Key additions vs. the old types:
 *   - PermissionDecisionReason for transparency (why was this prompted?)
 *   - PermissionSuggestion for "don't ask again" offers
 *   - Content-specific ask rules that survive even bypass mode
 *   - Safety checks that are immune to bypass
 */

export type PermissionMode =
  | 'default'
  | 'acceptEdits'
  | 'bypass'
  | 'plan';

// ─── Permission Result ──────────────────────────────────────────────

export type PermissionBehavior = 'allow' | 'deny' | 'ask' | 'passthrough';

export type PermissionDecisionReasonType =
  | 'mode'
  | 'rule'
  | 'toolCheck'
  | 'safetyCheck'
  | 'requiresInteraction'
  | 'workingDir'
  | 'contentAsk'
  | 'other';

export interface PermissionDecisionReason {
  type: PermissionDecisionReasonType;
  message?: string;
  ruleSource?: string;
}

export interface PermissionSuggestion {
  label: string;
  description: string;
  behavior: 'allow' | 'allowAlways' | 'deny';
}

export interface PermissionResult {
  behavior: PermissionBehavior;
  message?: string;
  decisionReason?: PermissionDecisionReason;
  suggestions?: PermissionSuggestion[];
  /** Input override — set when the tool implementation transforms the input */
  updatedInput?: Record<string, unknown>;
  /** If true, this permission request survives even bypass mode */
  requireExplicitUserApproval?: boolean;
}

// ─── Permission Rule ───────────────────────────────────────────────

export type PermissionRuleSource =
  | 'userSettings'
  | 'projectSettings'
  | 'session'
  | 'skill';

export interface PermissionRule {
  toolName: string;
  /** Optional pattern for content-specific matching (e.g., "rm " for bash) */
  pattern?: string;
  behavior: 'allow' | 'deny' | 'ask';
  source?: PermissionRuleSource;
}

// ─── Permission Context ────────────────────────────────────────────

export interface ToolPermissionContext {
  mode: PermissionMode;
  alwaysAllowRules: PermissionRule[];
  alwaysDenyRules: PermissionRule[];
  /** Content-specific ask rules that survive even bypass mode */
  alwaysAskRules: PermissionRule[];
  workingDirectories: string[];
  /** Previous mode before entering plan mode (so we can restore) */
  prePlanMode?: PermissionMode;
}

export function getDefaultPermissionContext(): ToolPermissionContext {
  return {
    mode: 'default',
    alwaysAllowRules: [],
    alwaysDenyRules: [],
    alwaysAskRules: [],
    workingDirectories: [],
  };
}

// ─── Mode Helpers ──────────────────────────────────────────────────

export const PERMISSION_MODE_ORDER: PermissionMode[] = [
  'default',
  'acceptEdits',
  'bypass',
  'plan',
];

export function nextPermissionMode(current: PermissionMode): PermissionMode {
  const idx = PERMISSION_MODE_ORDER.indexOf(current);
  return PERMISSION_MODE_ORDER[(idx + 1) % PERMISSION_MODE_ORDER.length];
}

export function modeLabel(mode: PermissionMode): string {
  switch (mode) {
    case 'default': return 'Default (ask)';
    case 'acceptEdits': return 'Accept Edits';
    case 'bypass': return 'Bypass (auto)';
    case 'plan': return 'Plan Mode';
  }
}

export function modeSymbol(mode: PermissionMode): string {
  switch (mode) {
    case 'default': return '🔒';
    case 'acceptEdits': return '✏️';
    case 'bypass': return '🔓';
    case 'plan': return '📋';
  }
}
