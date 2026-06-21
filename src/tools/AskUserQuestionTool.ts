/**
 * AskUserQuestionTool — Interactive user questioning for Cray Code.
 */

import { z } from 'zod';
import { buildTool, type ToolDef, type ToolUseContext, type ToolResult } from '../Tool.js';

export const ASK_USER_QUESTION_TOOL_NAME = 'ask_user';

const optionSchema = z.object({
  label: z.string().describe('Display text for this option'),
  description: z.string().describe('What this option means'),
});

const questionSchema = z.object({
  question: z.string().describe('The complete question to ask. Should end with a question mark.'),
  header: z.string().max(12).describe('Short label (max 12 chars). E.g., "Auth method", "Library".'),
  options: z.array(optionSchema).min(2).max(4).describe('Available choices (2-4)'),
  multiSelect: z.boolean().optional().default(false).describe('Allow multiple selections'),
});

const inputSchema = z.object({
  questions: z.array(questionSchema).min(1).max(4).describe('Questions to ask (1-4)'),
});

type Input = z.infer<typeof inputSchema>;

export const AskUserQuestionTool = buildTool({
  name: ASK_USER_QUESTION_TOOL_NAME,
  aliases: ['ask', 'question'],
  searchHint: 'ask user question interactive clarify',
  inputSchema,

  async description(input: Input): Promise<string> {
    return `Asks: ${input.questions[0]?.question.slice(0, 80)}`;
  },

  userFacingName(): string {
    return 'AskUser';
  },

  isReadOnly(): boolean {
    return true;
  },

  isConcurrencySafe(): boolean {
    return false; // Block on user input
  },

  async prompt(): Promise<string> {
    return `Use this tool when you need to ask the user for clarification. CRITICAL: do NOT guess or assume — if the user's request is ambiguous, incomplete, or has multiple valid interpretations, use this tool BEFORE starting work. Present 2-4 options when there are multiple approaches. Examples: "should I use library A or B?", "do you want a quick fix or full implementation?", "which file should this go in?". Only proceed without asking when the user's intent is 100% clear.`;
  },

  async call(input: Input, context: ToolUseContext): Promise<ToolResult<string>> {
    const formatted = input.questions.map((q, i) => {
      const options = q.options.map((o) => `  - ${o.label}: ${o.description}`).join('\n');
      return `Q${i + 1}: ${q.question}${q.multiSelect ? ' (multi-select)' : ''}\n${options}`;
    }).join('\n\n');

    return {
      data: formatted,
      content: `Questions presented to user:\n\n${formatted}`,
      title: `Questions (${input.questions.length})`,
    };
  },

  renderToolUseMessage(input: Input): string {
    return `Asking: ${input.questions.map((q) => q.question).join(' | ')}`;
  },
});
