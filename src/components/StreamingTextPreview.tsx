/**
 * StreamingTextPreview — Live text streaming display during API response.
 *
 * Shows only complete lines (ending with \n). The currently-in-progress
 * line is hidden until a newline arrives, preventing visual jitter on
 * each character delta.
 *
 * Claude Code pattern: REPL.tsx:1473 — `visibleStreamingText`
 */
import React from 'react';
import { Text, Box } from 'ink';
import { Markdown } from './Markdown.js';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE } from '../constants/figures.js';

interface Props {
  text: string;
  /** Dim the streaming text vs final rendered text */
  dimmed?: boolean;
}

export const StreamingTextPreview: React.FC<Props> = ({ text, dimmed = false }) => {
  // Only show complete lines (ending with \n), hide partial last line
  const lastNewline = text.lastIndexOf('\n');
  const visibleText = lastNewline >= 0
    ? text.substring(0, lastNewline + 1)
    : null;

  // Show a brief hint for the partial line being written
  const partialLine = lastNewline >= 0 && lastNewline < text.length - 1
    ? text.substring(lastNewline + 1)
    : !visibleText ? text : null;

  if (!visibleText && !partialLine) return null;

  const lines = visibleText
    ? visibleText.split('\n').filter(l => l.trim())
    : [];

  return (
    <Box flexDirection="column" marginBottom={1}>
      {lines.map((line, i) => (
        <Box key={`stream-${i}`} flexDirection="row">
          <Box flexShrink={0} minWidth={2} marginRight={1}>
            <Text color={dimmed ? CRAY_THEME.dimmed : CRAY_THEME.text}>
              {BLACK_CIRCLE}
            </Text>
          </Box>
          <Box flexShrink={1}>
            <Markdown>{line}</Markdown>
          </Box>
        </Box>
      ))}
      {/* Partial line (currently being written) */}
      {partialLine && partialLine.trim() && (
        <Box flexDirection="row">
          <Box flexShrink={0} minWidth={2} marginRight={1}>
            <Text dimColor>{BLACK_CIRCLE}</Text>
          </Box>
          <Box flexShrink={1}>
            <Text dimColor italic>{partialLine}</Text>
          </Box>
        </Box>
      )}
    </Box>
  );
};
