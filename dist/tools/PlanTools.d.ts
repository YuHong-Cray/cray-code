/**
 * PlanTools — Enter/Exit plan mode tools for Cray Code.
 * Plan mode allows the agent to design an approach before implementation.
 * When plan mode is active, the query loop restricts write/execute tools
 * and injects a plan-mode system directive.
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const ENTER_PLAN_TOOL_NAME = "enter_plan_mode";
export declare const EnterPlanModeTool: ToolDef<z.ZodObject<{}, "strip", z.ZodTypeAny, {}, {}>, string>;
export declare const EXIT_PLAN_TOOL_NAME = "exit_plan_mode";
export declare const ExitPlanModeTool: ToolDef<z.ZodObject<{
    plan: z.ZodString;
}, "strip", z.ZodTypeAny, {
    plan: string;
}, {
    plan: string;
}>, string>;
//# sourceMappingURL=PlanTools.d.ts.map