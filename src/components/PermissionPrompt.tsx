/**
 * PermissionPrompt — Pure display component. Input is handled by ReplScreen's useInput.
 */
import React from 'react';
import { Text, Box } from 'ink';

interface Props {
  toolName: string;
  message: string;
}

export const PermissionPrompt: React.FC<Props> = ({ toolName, message }) => {
  return (
    <Box flexDirection="column" marginY={1} paddingLeft={2}>
      <Box>
        <Text color="#FDCB6E" bold>  ⚡ </Text>
        <Text>{message}</Text>
      </Box>
      <Box marginTop={1}>
        <Box marginRight={2}><Text color="#6C5CE7" bold>[Y]</Text><Text> Yes</Text></Box>
        <Box marginRight={2}><Text color="#6C5CE7" bold>[A]</Text><Text> Always</Text></Box>
        <Box marginRight={2}><Text color="#6C5CE7" bold>[N]</Text><Text> No</Text></Box>
      </Box>
      <Text dimColor>  Press Y / A / N or Esc</Text>
    </Box>
  );
};
