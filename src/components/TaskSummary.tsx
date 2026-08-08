/**
 * TaskSummary — Structured task completion summary for Cray Code.
 *
 * Renders after a task completes, showing:
 *   - File changes with per-file diff stats
 *   - Toggleable inline diff for each file (controlled by showDiffs prop)
 *   - Total lines added/removed
 *   - Execution duration
 *
 * Inspired by Claude Code's post-task summary format.
 */
import React from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE, HEAVY_HORIZONTAL } from '../constants/figures.js';
import type { DiffResult } from '../utils/diff.js';
import { DiffBlock, formatStats } from './DiffBlock.js';

// ─── Types ──────────────────────────────────────────────────────

export interface SummaryFile {
  file: string;
  tool: string;
  detail?: string;
  diff?: DiffResult;
}

export interface TaskSummaryData {
  /** Files that were modified/created */
  files: SummaryFile[];
  /** Execution duration string (e.g. "3m 5s") */
  duration?: string;
  /** Total turns taken */
  totalTurns?: number;
  /** Total input tokens across all turns */
  totalInputTokens?: number;
  /** Total output tokens across all turns */
  totalOutputTokens?: number;
  /** Human-readable description of what was accomplished */
  description?: string;
  /** Thinking elapsed time in seconds (from thinking_done) */
  thinkingElapsed?: number;
}

// ─── Component ─────────────────────────────────────────────────

export const TaskSummary: React.FC<{ data: TaskSummaryData; terminalWidth?: number; diffsExpanded?: boolean }> = React.memo(({
  data,
  terminalWidth = 80,
  diffsExpanded = false,
}) => {
  const { files, duration, totalTurns, totalInputTokens, totalOutputTokens, description, thinkingElapsed } = data;

  const totalAdded = files.reduce((sum, f) => sum + (f.diff?.added ?? 0), 0);
  const totalRemoved = files.reduce((sum, f) => sum + (f.diff?.removed ?? 0), 0);

  return (
    <Box flexDirection="column" marginBottom={1}
      borderStyle="round" borderColor={CRAY_THEME.primary}
      paddingLeft={1} paddingRight={1} marginTop={1}>

      {/* Header */}
      {description ? (
        <Box marginBottom={1}>
          <Text bold color={CRAY_THEME.primaryLight}>
            {description}
          </Text>
        </Box>
      ) : null}

      {/* File changes */}
      {files.length > 0 && (
        <>
          <Box marginBottom={1}>
            <Text bold color={CRAY_THEME.text}>
              {'📁 '}Files Changed
              {files.some(f => f.diff) ? <Text dimColor>  (o to toggle diffs)</Text> : null}
            </Text>
          </Box>
          {files.map((f, i) => (
            <Box key={i} flexDirection="column" marginLeft={1} marginBottom={1}>
              <Box>
                <Text color={CRAY_THEME.success}>{BLACK_CIRCLE}</Text>
                <Text color={CRAY_THEME.text}> {f.file}</Text>
                <Text dimColor>  ({f.tool})</Text>
                {f.diff && (
                  <Text color={CRAY_THEME.accent}>  {formatStats(f.diff)}</Text>
                )}
              </Box>
              {f.detail ? (
                <Box marginLeft={3}>
                  <Text color={CRAY_THEME.dimmed} wrap="wrap">{f.detail}</Text>
                </Box>
              ) : null}
              {/* Inline diff — toggle with 'o' key */}
              {diffsExpanded && f.diff && (
                <DiffBlock
                  diff={f.diff}
                  filePath={f.file}
                  operation={f.tool === 'write' || f.tool === 'create' ? 'write' : 'edit'}
                  terminalWidth={terminalWidth}
                  expanded={true}
                />
              )}
            </Box>
          ))}
        </>
      )}

      {/* Summary stats — always show at least duration & turns */}
      {(totalAdded > 0 || totalRemoved > 0 || totalTurns != null || totalInputTokens != null || duration || thinkingElapsed != null) && (
        <>
          <Box marginY={1} width={terminalWidth} overflowX="hidden">
            <Text dimColor>{HEAVY_HORIZONTAL.repeat(Math.min(40, Math.max(10, terminalWidth - 6)))}</Text>
          </Box>
          <Box marginBottom={1}>
            <Text bold color={CRAY_THEME.text}>
              {'📊 '}Summary
            </Text>
          </Box>
          {files.length > 0 && (
            <Box marginLeft={1}>
              <Text color={CRAY_THEME.text}>
                {files.length} file{files.length !== 1 ? 's' : ''} modified
              </Text>
            </Box>
          )}
          {totalAdded > 0 && (
            <Box marginLeft={1}>
              <Text color={CRAY_THEME.success}>
                +{totalAdded} line{totalAdded !== 1 ? 's' : ''} added
              </Text>
            </Box>
          )}
          {totalRemoved > 0 && (
            <Box marginLeft={1}>
              <Text color={CRAY_THEME.error}>
                -{totalRemoved} line{totalRemoved !== 1 ? 's' : ''} removed
              </Text>
            </Box>
          )}
          {totalTurns != null && (
            <Box marginLeft={1}>
              <Text dimColor>
                {totalTurns} turn{totalTurns !== 1 ? 's' : ''} taken
              </Text>
            </Box>
          )}
          {totalInputTokens != null && totalOutputTokens != null && (
            <Box marginLeft={1}>
              <Text dimColor>
                {totalInputTokens + totalOutputTokens} total tokens  ({totalInputTokens} in / {totalOutputTokens} out)
              </Text>
            </Box>
          )}
          {thinkingElapsed != null && thinkingElapsed > 0 && (
            <Box marginLeft={1}>
              <Text dimColor>
                Thought for {thinkingElapsed >= 60
                  ? `${Math.floor(thinkingElapsed / 60)}m ${Math.round(thinkingElapsed % 60)}s`
                  : `${thinkingElapsed.toFixed(1)}s`}
              </Text>
            </Box>
          )}
          {duration && (
            <Box marginLeft={1}>
              <Text dimColor>
                Duration: {duration}
              </Text>
            </Box>
          )}
        </>
      )}
    </Box>
  );
});