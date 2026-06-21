/**
 * PlanTools — Enter/Exit plan mode tools for Cray Code.
 * Plan mode allows the agent to design an approach before implementation.
 * When plan mode is active, the query loop restricts write/execute tools
 * and injects a plan-mode system directive.
 */

import { z } from 'zod';
import { buildTool, type ToolDef, type ToolUseContext, type ToolResult } from '../Tool.js';

export const ENTER_PLAN_TOOL_NAME = 'enter_plan_mode';

const enterInputSchema = z.object({});

export const EnterPlanModeTool = buildTool({
  name: ENTER_PLAN_TOOL_NAME,
  aliases: ['plan'],
  searchHint: 'plan mode architecture design',
  inputSchema: enterInputSchema,

  async description(): Promise<string> {
    return 'Enter plan mode to design implementation approach before coding';
  },

  userFacingName(): string {
    return 'EnterPlanMode';
  },

  isReadOnly(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    return false;
  },

  async prompt(): Promise<string> {
    return 'Use this tool BEFORE starting implementation on any complex or unfamiliar task. Plan mode restricts you to read-only tools (read, glob, grep, web_search). Explore the codebase, understand the architecture, design your approach, then use ExitPlanMode to present the plan for approval. Do NOT skip planning for complex tasks.';
  },

  async call(_input: {}, context: ToolUseContext): Promise<ToolResult<string>> {
    context.logDebug('Entering plan mode...');
    return {
      data: 'plan_mode_active',
      content: 'Plan mode activated. You can now explore the codebase and design your approach using read-only tools. Use ExitPlanMode when you have a complete plan.',
      contextModifier(ctx) {
        return { ...ctx, planMode: true };
      },
      title: 'Plan Mode: Active',
    };
  },
});

export const EXIT_PLAN_TOOL_NAME = 'exit_plan_mode';

const exitInputSchema = z.object({
  plan: z.string().describe('The implementation plan to present for approval'),
});

export const ExitPlanModeTool = buildTool({
  name: EXIT_PLAN_TOOL_NAME,
  aliases: ['exit_plan'],
  searchHint: 'plan mode exit exit plan',
  inputSchema: exitInputSchema,

  async description(): Promise<string> {
    return 'Exit plan mode and present the plan for approval';
  },

  userFacingName(): string {
    return 'ExitPlanMode';
  },

  isReadOnly(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    return false;
  },

  async call(input: { plan: string }, context: ToolUseContext): Promise<ToolResult<string>> {
    context.logDebug('Exiting plan mode...');
    return {
      data: input.plan,
      content: `Plan ready for review:\n\n${input.plan}`,
      contextModifier(ctx) {
        return { ...ctx, planMode: false };
      },
      title: 'Plan: Ready for Approval',
    };
  },
});
