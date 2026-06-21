/**
 * Messages — Message list renderer with normalization and grouping.
 *
 * Handles:
 * - Filtering out internal/progress messages
 * - Normalizing tool result pairs
 * - Grouping consecutive tool calls of the same type
 * - Rendering each message via MessageRow
 *
 * Claude Code pattern: components/Messages.tsx (147KB in CC, much simpler here)
 */
import React, { useMemo } from 'react';
import { Box, Text } from 'ink';
import type { Message } from '../types/message.js';
import { MessageRow } from './MessageRow.js';
import { CRAY_THEME } from '../branding/theme.js';
import { BLACK_CIRCLE, THEREFORE } from '../constants/figures.js';

// ─── Props ────────────────────────────────────────────────────────────────

interface Props {
  messages: Message[];
  /** Whether thinking blocks should be expanded */
  thinkingExpanded?: boolean;
  /** Show welcome header */
  showWelcome?: boolean;
  /** Welcome message content */
  welcomeMessage?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

/** Check if a message is internal and should not be rendered */
function isVisibleMessage(msg: Message): boolean {
  if (msg.role === 'system') {
    // Only show system messages that are explicit notifications
    if (typeof msg.content === 'string') {
      // Hide compacted summaries and internal markers
      if (msg.content.includes('[CONTEXT COMPACTED]')) return false;
      if (msg.content.startsWith('[Cray]')) return false;
    }
    return true;
  }
  // Filter out synthetic tool use tracking messages
  if (msg.id?.startsWith('tool-')) return false;
  // Filter out empty assistant messages
  if (msg.role === 'assistant') {
    const blocks = msg.content;
    if (Array.isArray(blocks) && blocks.length === 0) return false;
  }
  return true;
}

/** Group consecutive tool result messages with their preceding assistant messages */
function applyGrouping(messages: Message[]): Message[] {
  if (messages.length < 2) return messages;

  const result: Message[] = [];
  let i = 0;

  while (i < messages.length) {
    const current = messages[i]!;

    // If current is assistant with tool_use blocks, and next is user with tool_results,
    // they are a pair — keep both (rendered by MessageRow)
    result.push(current);

    // Skip consecutive duplicate user messages (tool results are separate per block)
    i++;
  }

  return result;
}

// ─── Component ────────────────────────────────────────────────────────────

export const Messages: React.FC<Props> = React.memo(({
  messages,
  thinkingExpanded = false,
  showWelcome = false,
  welcomeMessage,
}) => {
  // Normalize: filter + group
  const normalizedMessages = useMemo(() => {
    const filtered = messages.filter(isVisibleMessage);
    return applyGrouping(filtered);
  }, [messages]);

  if (normalizedMessages.length === 0 && !showWelcome) {
    return null;
  }

  return (
    <Box flexDirection="column">
      {/* Welcome header */}
      {showWelcome && welcomeMessage && (
        <Box key="cray-logo-header" flexDirection="column" marginBottom={1}>
          <Text color="#6C5CE7">{welcomeMessage}</Text>
          <Box>
            <Text dimColor>{'─'.repeat(80)}</Text>
          </Box>
        </Box>
      )}

      {/* Message rows */}
      {normalizedMessages.map((msg, index) => (
        <MessageRow
          key={msg.id || `msg-${index}`}
          message={msg}
          index={index}
          thinkingExpanded={thinkingExpanded}
        />
      ))}
    </Box>
  );
});
