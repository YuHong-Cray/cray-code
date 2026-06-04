/**
 * AgentTool — Sub-agent spawning and management for Cray Code.
 * This is the most powerful tool: it creates child agents that run their own
 * query loops with restricted tool sets, enabling parallel task execution.
 *
 * Architecture:
 * - Foreground agents run inline, streaming results back to the caller
 * - Background agents run asynchronously with progress notification
 * - Worktree isolation supported for safe parallel filesystem operations
 * - Built-in agent types: general-purpose, explore, plan, code-review
 */
import { z } from 'zod';
import { type ToolDef } from '../Tool.js';
export declare const AGENT_TOOL_NAME = "agent";
export declare const LEGACY_AGENT_TOOL_NAME = "task";
/** Built-in agent type definitions */
export declare const BUILT_IN_AGENTS: {
    'general-purpose': {
        name: string;
        description: string;
        allowedTools: string[];
    };
    explore: {
        name: string;
        description: string;
        allowedTools: string[];
    };
    'code-review': {
        name: string;
        description: string;
        allowedTools: string[];
    };
    plan: {
        name: string;
        description: string;
        allowedTools: string[];
    };
};
export type BuiltInAgentType = keyof typeof BUILT_IN_AGENTS;
export declare const AgentTool: ToolDef<z.ZodObject<{
    description: z.ZodString;
    prompt: z.ZodString;
    subagent_type: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodEnum<["sonnet", "opus", "haiku"]>>;
    run_in_background: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    isolation: z.ZodOptional<z.ZodEnum<["worktree"]>>;
}, "strip", z.ZodTypeAny, {
    description: string;
    prompt: string;
    run_in_background: boolean;
    model?: "sonnet" | "opus" | "haiku" | undefined;
    subagent_type?: string | undefined;
    isolation?: "worktree" | undefined;
}, {
    description: string;
    prompt: string;
    model?: "sonnet" | "opus" | "haiku" | undefined;
    subagent_type?: string | undefined;
    run_in_background?: boolean | undefined;
    isolation?: "worktree" | undefined;
}>, string>;
//# sourceMappingURL=AgentTool.d.ts.map