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
import type { PermissionResult, PermissionRule, ToolPermissionContext, PermissionMode } from '../types/permission.js';
export declare function hasPermissionsToUseTool(tool: ToolDef<any, any>, input: Record<string, unknown>, context: ToolPermissionContext): Promise<PermissionResult>;
export declare function addPermissionRule(rule: PermissionRule, context: ToolPermissionContext): ToolPermissionContext;
export declare function setPermissionMode(mode: PermissionMode, context: ToolPermissionContext): ToolPermissionContext;
//# sourceMappingURL=permissions.d.ts.map