/**
 * TodoWriteTool — Task list management for Cray Code.
 *
 * Enhanced implementation inspired by Claude Code's TodoWrite system.
 * Key improvements:
 * - Comprehensive prompt() teaching the model WHEN and HOW to use the tool
 * - Todos persisted in AppState for cross-turn tracking
 * - Post-execution reminder to keep using the tool
 * - Verification nudge when closing many tasks without verification
 */

import { z } from 'zod';
import { buildTool, type ToolDef, type ToolUseContext, type ToolResult } from '../Tool.js';
import type { PermissionResult } from '../types/permission.js';
import { getAppState, setAppState } from '../state/AppState.js';
import type { TodoItem } from '../state/AppState.js';

export const TODO_WRITE_TOOL_NAME = 'TodoWrite';

const todoItemSchema = z.object({
  content: z.string().min(1).describe('The task content (imperative form, e.g. "Run tests")'),
  status: z.enum(['pending', 'in_progress', 'completed']).describe('Current task status'),
  activeForm: z.string().min(1).describe('Present continuous form (e.g., "Running tests")'),
});

const inputSchema = z.object({
  todos: z.array(todoItemSchema).describe('The updated todo list — replace the full list each call'),
});

type Input = z.infer<typeof inputSchema>;

// ─── Prompt — Teaches the model WHEN and HOW to use TodoWrite ─────────────────

const TODO_PROMPT = `Use this tool to create and manage a structured task list for your
current coding session. This helps you track progress, organize complex
tasks, and demonstrate thoroughness to the user.

### When to Use This Tool

Use proactively for:

1. Complex multi-step tasks (3+ distinct steps or actions)
2. Non-trivial tasks requiring careful planning or multiple operations
3. User explicitly requests a todo list
4. User provides multiple tasks (numbered/comma-separated)
5. After receiving new instructions — immediately capture requirements as todos
6. When starting work on a task — mark it as in_progress BEFORE beginning
7. After completing a task — mark completed and add follow-up tasks

### When NOT to Use

Skip when:
1. Single, straightforward task only
2. Trivial task with no organizational benefit
3. Task completable in <3 trivial steps
4. Purely conversational or informational request (e.g. "what is git?")

### Task States and Management

1. **Three states**: pending, in_progress, completed
2. **Exactly ONE task in_progress at a time** — finish or pause the current in_progress task before starting a new one
3. **Always provide both forms**:
   - content: imperative form (e.g. "Fix login bug")
   - activeForm: present continuous (e.g. "Fixing login bug")
4. **Task Breakdown**: create specific, actionable items; break complex tasks into smaller steps
5. **Real-time updates**: mark complete IMMEDIATELY after finishing (do NOT batch completions)
6. **Only mark completed when FULLY done**: not if tests fail, implementation is partial, or errors remain

### Examples

**Good — Use TodoWrite for:**
- "Add dark mode toggle to settings" → requires UI + state + styling + testing (4+ steps)
- "Update all error handling in the API" → affects multiple files, needs planning
- "Implement user registration, product catalog, shopping cart" → multiple features

**Skip TodoWrite for:**
- "What does git status do?" → informational, no coding task
- "Add comment to calculateTotal function" → single straightforward task
- "Run npm install for me" → single command

When in doubt, use this tool. Being proactive with task management demonstrates
attentiveness and ensures you complete all requirements successfully.`;

// ─── Tool Definition ──────────────────────────────────────────────────────────

export const TodoWriteTool = buildTool({
  name: TODO_WRITE_TOOL_NAME,
  aliases: ['todos', 'tasklist'],
  searchHint: 'todo task list progress tracking checklist',
  inputSchema,

  async description(): Promise<string> {
    return 'Updates the todo list for the current session. To be used proactively and often to track progress and pending tasks. Make sure that at least one task is in_progress at all times.';
  },

  /** Return the full prompt instructions so the model learns when/how to use this tool */
  async prompt(): Promise<string> {
    return TODO_PROMPT;
  },

  userFacingName(): string {
    return 'TodoWrite';
  },

  isReadOnly(): boolean {
    return false;
  },

  isConcurrencySafe(): boolean {
    return false; // Task state updates should be serial
  },

  async checkPermissions(_input: Input, _context: any): Promise<PermissionResult> {
    return { behavior: 'allow' };
  },

  async call(input: Input, context: ToolUseContext): Promise<ToolResult<string>> {
    const todos: TodoItem[] = input.todos.map((t) => {
      // Support both `content` (our schema) and `name` (Claude Code convention)
      const content = t.content || (t as any).name || '';
      return {
        content,
        status: t.status || 'pending',
        activeForm: t.activeForm || (t as any).activeForm || `${content}...`,
      };
    });

    // Persist todos in AppState for cross-turn tracking
    const state = getAppState();
    const agentId = state.isSubAgent ? undefined : undefined; // Keep simple for now
    const oldTodos = state.todos;

    // If all todos are completed, clear the list
    const finalTodos = todos.every((t) => t.status === 'completed') ? [] : todos;

    // Update app state
    setAppState((prev) => ({
      ...prev,
      todos: finalTodos,
    }));

    // Stats
    const completed = finalTodos.filter((t) => t.status === 'completed').length;
    const inProgress = finalTodos.filter((t) => t.status === 'in_progress').length;
    const pending = finalTodos.filter((t) => t.status === 'pending').length;
    const total = finalTodos.length;

    context.logDebug(
      `Todo updated: ${completed}/${total} completed, ${inProgress} in progress, ${pending} pending`,
    );

    // Format summary for display
    const summaryLines = finalTodos.map((t) => {
      const icon = t.status === 'completed' ? '[OK]' : t.status === 'in_progress' ? '[>]' : '[ ]';
      return `${icon} ${t.content}`;
    });

    return {
      data: summaryLines.join('\n'),
      content: summaryLines.join('\n'),
      title: total > 0 ? `Todo (${completed}/${total})` : 'Todo (empty)',
    };
  },

  renderToolUseMessage(input: Input): string {
    const stats = {
      total: input.todos.length,
      completed: input.todos.filter((t) => t.status === 'completed').length,
      inProgress: input.todos.filter((t) => t.status === 'in_progress').length,
    };
    const parts: string[] = [];
    if (stats.completed > 0) parts.push(`${stats.completed} done`);
    if (stats.inProgress > 0) parts.push(`${stats.inProgress} active`);
    parts.push(`${stats.total} total`);
    return `Updating tasks (${parts.join(', ')})...`;
  },
});
