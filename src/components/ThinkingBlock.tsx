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
import React, { useState } from 'react';
import { Text, Box } from 'ink';
import { THEREFORE } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';

// ─── Props ──────────────────────────────────────────────────────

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

// ─── Component ─────────────────────────────────────────────────

export const ThinkingBlock: React.FC<Props> = React.memo(({
  thinking,
  expanded: forceExpanded = false,
  hideInTranscript = false,
  showToggleHint = true,
  elapsed,
}) => {
  const [expanded, setExpanded] = useState(forceExpanded);

  if (!thinking || hideInTranscript) return null;

  const isExpanded = forceExpanded || expanded;
  // Only show elapsed when it's genuinely available (> 0 seconds).
  // 0.0s is misleading — it means the timing metadata was unavailable or
  // the thinking was instantaneous (both cases: don't show anything).
  const duration = (elapsed != null && elapsed > 0) ? ` ${elapsed.toFixed(1)}s` : '';
  const tokens = ` ${Math.round(thinking.length / 4)} tokens`;

  // ── Collapsed: one line ──
  if (!isExpanded) {
    return (
      <Box>
        <Text dimColor italic>
          {THEREFORE} Thinking{duration}
          <Text dimColor> · {tokens}</Text>
          {showToggleHint && (
            <Text dimColor>  (o to expand)</Text>
          )}
        </Text>
      </Box>
    );
  }

  // ── Expanded: header + content ──
  return (
    <Box flexDirection="column" gap={1}>
      <Text dimColor italic>
        {THEREFORE} Thinking{duration} · {tokens}
      </Text>
      <Box paddingLeft={2}>
        <Text dimColor>
          {thinking.length > 2000
            ? thinking.slice(0, 2000) + '\n…[truncated]'
            : thinking}
        </Text>
      </Box>
    </Box>
  );
});
