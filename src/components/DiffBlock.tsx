/**
 * DiffBlock — Renders a unified diff in Claude Code style.
 *
 * Claude Code format:
 * ───────────────────────────────────────────────────────────────── Overwrite file
 *  tank_game.py
 * ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 *   1  """
 *   2 -old line
 *   2 +new line
 *   3  context line
 *
 * Collapsible: auto-expand if <20 lines, collapsed otherwise.
 * Color-coded: green for added, red for removed.
 */
import React, { useState } from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
import { MESSAGE_RESPONSE_PREFIX } from '../constants/figures.js';
import type { DiffResult } from '../utils/diff.js';

// ─── Props ──────────────────────────────────────────────────────

interface Props {
  diff: DiffResult;
  filePath: string;
  operation: 'write' | 'edit' | 'overwrite' | 'create';
  /** Terminal width for full-width separators */
  terminalWidth?: number;
  /** If provided, use this as controlled expanded state (instead of internal) */
  expanded?: boolean;
}

// ─── Constants ───────────────────────────────────────────────────

const AUTO_EXPAND_MAX_LINES = 20;
const TRUNCATE_AFTER_LINES = 200;

// ─── Component ─────────────────────────────────────────────────

export const DiffBlock: React.FC<Props> = React.memo(({
  diff,
  filePath,
  operation,
  terminalWidth = 80,
  expanded: controlledExpanded,
}) => {
  const totalDiffLines = diff.hunks.reduce((sum, h) => sum + h.lines.length, 0);
  const shouldAutoExpand = totalDiffLines <= AUTO_EXPAND_MAX_LINES;
  // Use controlled prop if provided, otherwise internal state
  const [internalExpanded, setInternalExpanded] = useState(shouldAutoExpand);
  const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const stats = formatStats(diff);
  const sepWidth = Math.max(terminalWidth - 4, 40);

  // Collapsed view: one line with ⎿ prefix and stats
  if (!expanded) {
    return (
      <Box marginLeft={2} marginBottom={1}>
        <Text dimColor italic>
          {MESSAGE_RESPONSE_PREFIX}  {filePath} — {stats}  (o to expand)
        </Text>
      </Box>
    );
  }

  // Expanded view: Claude Code style diff
  const opLabel = operation === 'write' || operation === 'create' ? 'New file'
    : operation === 'edit' ? 'Edit'
    : operation === 'overwrite' ? 'Overwrite' : operation;

  return (
    <Box flexDirection="column" marginLeft={2} marginBottom={1}>
      {/* Collapse hint line */}
      <Box>
        <Text dimColor italic>
          {MESSAGE_RESPONSE_PREFIX}  {filePath} — {stats}
        </Text>
      </Box>

      {/* Separator with operation name — Claude Code style: "───── Operation" */}
      <Box width={terminalWidth} overflowX="hidden">
        <Text dimColor>
          {MESSAGE_RESPONSE_PREFIX}{'─'.repeat(Math.max(2, sepWidth - opLabel.length - 4))} {opLabel}
        </Text>
      </Box>

      {/* File path */}
      <Box marginLeft={2}>
        <Text bold color={CRAY_THEME.text}>{filePath}</Text>
      </Box>

      {/* Dotted separator — ╌╌╌... ╌ is fullwidth in CJK terminals */}
      <Box marginLeft={2} overflowX="hidden">
        <Text dimColor>{'╌'.repeat(sepWidth)}</Text>
      </Box>

      {/* Diff lines — explicitly column to keep each line on its own row */}
      <Box flexDirection="column">
        {renderDiffLines(diff, TRUNCATE_AFTER_LINES, totalDiffLines)}
      </Box>
    </Box>
  );
});

// ─── Render helpers ──────────────────────────────────────────────

function renderDiffLines(diff: DiffResult, maxLines: number, totalLines: number): React.ReactNode {
  let linesRendered = 0;
  const nodes: React.ReactNode[] = [];
  let truncated = false;

  for (const hunk of diff.hunks) {
    if (truncated) break;

    for (const line of hunk.lines) {
      if (linesRendered >= maxLines) {
        truncated = true;
        break;
      }

      // Format line numbers like Claude Code: right-aligned 4-char field
      const lineNum = line.type === 'add'
        ? (line.newLineNo != null ? String(line.newLineNo) : '')
        : (line.oldLineNo != null ? String(line.oldLineNo) : '');
      const lineNoStr = ` ${lineNum.padStart(3)}`;

      const prefix = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
      const color = line.type === 'add'
        ? CRAY_THEME.success
        : line.type === 'del'
          ? CRAY_THEME.error
          : CRAY_THEME.dimmed;

      nodes.push(
        <Box key={`l-${linesRendered}`} flexDirection="row">
          <Text color={CRAY_THEME.dimmed}>{lineNoStr}</Text>
          <Text color={color} wrap="wrap">{prefix} {line.text}</Text>
        </Box>,
      );

      linesRendered++;
    }
  }

  if (truncated) {
    nodes.push(
      <Box key="truncated">
        <Text dimColor>… [{totalLines - maxLines} more lines truncated]</Text>
      </Box>,
    );
  }

  return <>{nodes}</>;
}

// ─── Format helpers ──────────────────────────────────────────────

export function formatStats(diff: DiffResult): string {
  const parts: string[] = [];
  if (diff.added > 0) parts.push(`+${diff.added}`);
  if (diff.removed > 0) parts.push(`-${diff.removed}`);
  if (parts.length === 0) return '0 changes';
  return parts.join('/') + ` line${diff.added + diff.removed !== 1 ? 's' : ''}`;
}
