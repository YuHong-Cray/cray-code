/**
 * Permission types for Cray Code — mirrors Claude Code's permission system.
 *
 * Key additions vs. the old types:
 *   - PermissionDecisionReason for transparency (why was this prompted?)
 *   - PermissionSuggestion for "don't ask again" offers
 *   - Content-specific ask rules that survive even bypass mode
 *   - Safety checks that are immune to bypass
 */
export type PermissionMode = 'default' | 'acceptEdits' | 'bypass' | 'plan';
export type PermissionBehavior = 'allow' | 'deny' | 'ask' | 'passthrough';
export type PermissionDecisionReasonType = 'mode' | 'rule' | 'toolCheck' | 'safetyCheck' | 'requiresInteraction' | 'workingDir' | 'contentAsk' | 'other';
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
export type PermissionRuleSource = 'userSettings' | 'projectSettings' | 'session';
export interface PermissionRule {
    toolName: string;
    /** Optional pattern for content-specific matching (e.g., "rm " for bash) */
    pattern?: string;
    behavior: 'allow' | 'deny' | 'ask';
    source?: PermissionRuleSource;
}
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
export declare function getDefaultPermissionContext(): ToolPermissionContext;
export declare const PERMISSION_MODE_ORDER: PermissionMode[];
export declare function nextPermissionMode(current: PermissionMode): PermissionMode;
export declare function modeLabel(mode: PermissionMode): string;
export declare function modeSymbol(mode: PermissionMode): string;
//# sourceMappingURL=permission.d.ts.map