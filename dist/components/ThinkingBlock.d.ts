/**
 * ThinkingBlock — Renders model thinking inline, Claude Code style.
 *
 * Collapsed (default, streaming or finished):
 *   ∴ Thinking  [Ctrl+O to expand]
 *
 * Expanded (press 'o' or in transcript/verbose mode):
 *   ∴ Thinking…
 *     [thinking content in dimmed markdown]
 *
 * Referenced from Claude Code's AssistantThinkingMessage.tsx.
 */
import React from 'react';
interface Props {
    thinking: string;
    /** Force expanded mode (e.g., transcript or verbose) */
    expanded?: boolean;
    /** Hide this block entirely (used for past thinking in transcript mode) */
    hideInTranscript?: boolean;
    /** Show a toggle hint "o to expand" when collapsed */
    showToggleHint?: boolean;
    /** Elapsed time in seconds */
    elapsed?: number;
}
export declare const ThinkingBlock: React.FC<Props>;
export {};
//# sourceMappingURL=ThinkingBlock.d.ts.map