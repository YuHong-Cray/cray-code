/**
 * Permission types for Cray Code — mirrors Claude Code's permission system.
 *
 * Key additions vs. the old types:
 *   - PermissionDecisionReason for transparency (why was this prompted?)
 *   - PermissionSuggestion for "don't ask again" offers
 *   - Content-specific ask rules that survive even bypass mode
 *   - Safety checks that are immune to bypass
 */
export function getDefaultPermissionContext() {
    return {
        mode: 'default',
        alwaysAllowRules: [],
        alwaysDenyRules: [],
        alwaysAskRules: [],
        workingDirectories: [],
    };
}
// ─── Mode Helpers ──────────────────────────────────────────────────
export const PERMISSION_MODE_ORDER = [
    'default',
    'acceptEdits',
    'bypass',
    'plan',
];
export function nextPermissionMode(current) {
    const idx = PERMISSION_MODE_ORDER.indexOf(current);
    return PERMISSION_MODE_ORDER[(idx + 1) % PERMISSION_MODE_ORDER.length];
}
export function modeLabel(mode) {
    switch (mode) {
        case 'default': return 'Default (ask)';
        case 'acceptEdits': return 'Accept Edits';
        case 'bypass': return 'Bypass (auto)';
        case 'plan': return 'Plan Mode';
    }
}
export function modeSymbol(mode) {
    switch (mode) {
        case 'default': return '🔒';
        case 'acceptEdits': return '✏️';
        case 'bypass': return '🔓';
        case 'plan': return '📋';
    }
}
//# sourceMappingURL=permission.js.map