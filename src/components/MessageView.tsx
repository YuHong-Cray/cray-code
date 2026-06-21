/**
 * MessageView — renders a single message with all content blocks.
 */
import React from 'react';
import { Text, Box } from 'ink';
import type { Message } from '../types/message.js';
import { ThinkingBlock } from './ThinkingBlock.js';

interface Props {
  message: Message;
  index: number;
}

export const MessageView: React.FC<Props> = ({ message, index }) => {
  if (message.role === 'user') {
    const text = typeof message.content === 'string'
      ? message.content
      : message.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
    return (
      <Box key={message.id} marginY={1} flexDirection="column">
        <Text bold color="#A29BFE">
          Cray&gt; {text.slice(0, 500)}
        </Text>
      </Box>
    );
  }

  // System messages — render as dim informational text (command results, status, etc.)
  if (message.role === 'system') {
    const sysText = typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? message.content.map((c: any) => (typeof c === 'string' ? c : c.text ?? '')).join('')
        : String(message.content ?? '');
    if (!sysText.trim()) return null;
    return (
      <Box key={message.id} flexDirection="column" marginBottom={1}>
        <Text color="#636E72">{sysText}</Text>
      </Box>
    );
  }

  // Assistant message
  const content = Array.isArray(message.content) ? message.content : [{ type: 'text' as const, text: String(message.content) }];

  return (
    <Box key={message.id} flexDirection="column" marginBottom={1}>
      {content.map((block, bi) => {
        switch (block.type) {
          case 'thinking':
            return <ThinkingBlock key={`t-${bi}`} thinking={block.thinking ?? ''} />;
          case 'text':
            return (
              <Box key={`x-${bi}`}>
                <Text>{block.text}</Text>
              </Box>
            );
          case 'tool_use':
            return (
              <Box key={`tu-${bi}`} marginLeft={2}>
                <Text color="#74B9FF">  🔧 {block.name}({JSON.stringify(block.input).slice(0, 80)})</Text>
              </Box>
            );
          case 'tool_result': {
            const resultText = typeof block.content === 'string'
              ? block.content
              : block.content?.map((c: any) => c.text ?? '').join('') ?? '';
            const short = resultText.slice(0, 120).replace(/\n/g, ' ');
            return (
              <Box key={`tr-${bi}`} marginLeft={4}>
                <Text dimColor>{short}{resultText.length > 120 ? '...' : ''}</Text>
              </Box>
            );
          }
          default:
            return null;
        }
      })}
    </Box>
  );
};
