/**
 * StreamingToolUsePreview — Live tool input display during streaming.
 *
 * Shows tool name + partial JSON input as it arrives from the API.
 * Replaced by the final ToolCallBlock when the tool_end event fires.
 */
import React from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';

interface Props {
  toolName: string;
  partialInput: string;
}

export const StreamingToolUsePreview: React.FC<Props> = ({
  toolName,
  partialInput,
}) => {
  // Show a preview of the partial JSON input
  const preview = partialInput.length > 0
    ? formatPartialJson(partialInput, 80)
    : '{}';

  return (
    <Box marginLeft={2} marginBottom={1}>
      <Text color={CRAY_THEME.warning}>
        {"  λ "}
      </Text>
      <Text bold color={CRAY_THEME.accent}>
        {toolName}
      </Text>
      <Text dimColor>
        {` (${preview}...)`}
      </Text>
    </Box>
  );
};

/** Format partial JSON string for display — truncate and show trailing indicator */
function formatPartialJson(partial: string, maxLen: number): string {
  // Show only first line (most tool inputs are single-line JSON)
  const firstLine = partial.split('\n')[0] ?? partial;
  if (firstLine.length <= maxLen) return firstLine;
  return firstLine.slice(0, maxLen - 3) + '...';
}
