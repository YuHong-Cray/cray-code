/**
 * ToolCallBlock — Renders a tool call and its result in Claude Code style.
 *
 * Format (status indicator colors follow semantics):
 *   ● ToolName (arg1, arg2…)      [pending — dimmed grey]
 *   ⠋ ToolName (arg1, arg2…)      [running — purple spinner]
 *   ● ToolName (arg1, arg2…)      [done — green pass]
 *   ● ToolName (error summary)     [error — red fail]
 *   ● ToolName (cancelled)         [cancelled — yellow]
 *
 * For write/edit tools, when done, shows diff stats inline:
 *   ● Write  (file.py)  +120 lines
 *
 * Uses terminal symbols instead of emoji for broader terminal compatibility.
 * Tool name is bold, arguments are dimmed in parentheses.
 *
 * Referenced from Claude Code's AssistantToolUseMessage.tsx.
 */
import React from 'react';
import type { DiffResult } from '../utils/diff.js';
interface Props {
    toolName: string;
    input: Record<string, unknown>;
    status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
    result?: string;
    /** Human-readable label for the tool call (one-liner summary) */
    label?: string;
    /** Optional diff result for write/edit tools (shown when done) */
    diff?: DiffResult;
}
export declare const ToolCallBlock: React.FC<Props>;
/**
 * Increment the global spinner frame counter.
 * Called by the REPL on each render tick to animate running tools.
 */
export declare function tickSpinner(): void;
export {};
//# sourceMappingURL=ToolCallBlock.d.ts.map