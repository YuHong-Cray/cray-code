/**
 * SkillTool — Invokes skills (bundled or disk-based) for Cray Code.
 *
 * Mirrors Claude Code's SkillTool: skills extend agent capabilities by
 * injecting specialized instructions into the conversation and restricting
 * the available tool set.
 *
 * Two execution contexts:
 * - inline:  Skill content is injected as a user message. The model sees the
 *            instructions in subsequent turns. Tools are restricted via
 *            contextModifier.
 * - fork:    A sub-agent is spawned with the skill content. It runs an
 *            independent tool loop and returns the final result.
 */
import { z } from 'zod';
export declare const SKILL_TOOL_NAME = "skill";
export declare const SkillTool: import("../Tool.js").ToolDef<z.ZodObject<{
    skill: z.ZodString;
    args: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    skill: string;
    args?: string | undefined;
}, {
    skill: string;
    args?: string | undefined;
}>, {
    success: boolean;
    skillName: string;
    context: string;
    result?: string;
}>;
//# sourceMappingURL=SkillTool.d.ts.map