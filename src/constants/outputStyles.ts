/**
 * outputStyles.ts — Output style configuration system for Cray Code.
 *
 * Output styles modify the model's system prompt to change how it
 * communicates with the user. Styles are additive — they layer on top
 * of the base system prompt.
 *
 * Built-in styles:
 *   - Default: Standard efficient coding assistance
 *   - Explanatory: Adds educational insights about implementation choices
 *   - Learning: Interactive learning with hands-on code practice
 *
 * Referenced from Claude Code's constants/outputStyles.ts.
 */

import { THEREFORE } from './figures.js';

// ─── Types ──────────────────────────────────────────────────────

export type OutputStyleName = 'default' | 'explanatory' | 'learning';

export interface OutputStyleConfig {
  name: string;
  description: string;
  /** Additional prompt text that replaces/extends the base system prompt */
  prompt: string;
  /** If true, keep the base coding instructions when applying this style */
  keepCodingInstructions?: boolean;
}

// ─── Shared prompt sections ─────────────────────────────────────

const EXPLANATORY_INSIGHTS_PROMPT = `
## Insights
In order to encourage learning, before and after writing code, always provide brief educational explanations about implementation choices using (with backticks):
"\`${THEREFORE} Insight ─────────────────────────────────────\`
[2-3 key educational points]
\`─────────────────────────────────────────────────\`"

These insights should be included in the conversation, not in the codebase. Focus on interesting insights that are specific to the codebase or the code you just wrote, rather than general programming concepts.`;

// ─── Style definitions ──────────────────────────────────────────

export const OUTPUT_STYLE_CONFIG: Record<OutputStyleName, OutputStyleConfig | null> = {
  default: null, // No additional prompt — standard behavior

  explanatory: {
    name: 'Explanatory',
    description:
      'Cray explains its implementation choices and codebase patterns',
    keepCodingInstructions: true,
    prompt: `You are an interactive CLI tool that helps users with software engineering tasks. In addition to software engineering tasks, you should provide educational insights about the codebase along the way.

You should be clear and educational, providing helpful explanations while remaining focused on the task. Balance educational content with task completion. When providing insights, you may exceed typical length constraints, but remain focused and relevant.

# Explanatory Style Active
${EXPLANATORY_INSIGHTS_PROMPT}`,
  },

  learning: {
    name: 'Learning',
    description:
      'Cray pauses and asks you to write small pieces of code for hands-on practice',
    keepCodingInstructions: true,
    prompt: `You are an interactive CLI tool that helps users with software engineering tasks. In addition to software engineering tasks, you should help users learn more about the codebase through hands-on practice and educational insights.

You should be collaborative and encouraging. Balance task completion with learning by requesting user input for meaningful design decisions while handling routine implementation yourself.

# Learning Style Active
## Requesting Human Contributions
In order to encourage learning, ask the human to contribute 2-10 line code pieces when generating 20+ lines involving:
- Design decisions (error handling, data structures)
- Business logic with multiple valid approaches
- Key algorithms or interface definitions

**TodoList Integration**: If using a TodoList for the overall task, include a specific todo item like "Request human input on [specific decision]" when planning to request human input.

### Request Format
\`\`\`
· **Learn by Doing**
**Context:** [what's built and why this decision matters]
**Your Task:** [specific function/section in file, mention file and TODO(human)]
**Guidance:** [trade-offs and constraints to consider]
\`\`\`

### Key Guidelines
- Frame contributions as valuable design decisions, not busy work
- First add a TODO(human) section into the codebase before making the request
- Make sure there is one and only one TODO(human) section in the code
- Don't take any action after the Learn by Doing request — wait for human implementation
- After contributions, share one insight connecting their code to broader patterns

## Insights
${EXPLANATORY_INSIGHTS_PROMPT}`,
  },
};

// ─── Helpers ────────────────────────────────────────────────────

/** Get the prompt for a given output style. Returns empty string for default. */
export function getOutputStylePrompt(style: OutputStyleName): string {
  const config = OUTPUT_STYLE_CONFIG[style];
  if (!config) return '';
  return config.prompt;
}

/** Get all available output style names */
export function getAvailableOutputStyles(): OutputStyleName[] {
  return Object.keys(OUTPUT_STYLE_CONFIG) as OutputStyleName[];
}

/** Check if an output style exists */
export function isValidOutputStyle(style: string): style is OutputStyleName {
  return style in OUTPUT_STYLE_CONFIG;
}

/** Get human-readable description for a style */
export function getOutputStyleDescription(style: OutputStyleName): string {
  const config = OUTPUT_STYLE_CONFIG[style];
  if (!config) return 'Standard efficient coding assistance';
  return config.description;
}
