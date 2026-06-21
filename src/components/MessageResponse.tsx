/**
 * MessageResponse — Unified message indent prefix component.
 *
 * Wraps assistant responses and system messages with a consistent
 * left indent using the ⌿ (U+23BF) character.
 *
 * Uses React Context to prevent nested ⎿ characters — when a
 * MessageResponse is rendered inside another MessageResponse,
 * the inner one renders without the prefix.
 *
 * Referenced from Claude Code's MessageResponse.tsx.
 */
import React, { createContext, useContext } from 'react';
import { Box, Text } from 'ink';
import { MESSAGE_RESPONSE_PREFIX } from '../constants/figures.js';
import { CRAY_THEME } from '../branding/theme.js';

// ─── Context ────────────────────────────────────────────────────

const MessageResponseContext = createContext(false);

// ─── Props ──────────────────────────────────────────────────────

interface Props {
  children: React.ReactNode;
  /** Fixed height for the response row */
  height?: number;
}

// ─── Component ─────────────────────────────────────────────────

export function MessageResponse({ children, height }: Props): React.ReactNode {
  const isNested = useContext(MessageResponseContext);

  // Nested: render children directly (no double prefix)
  if (isNested) {
    return <>{children}</>;
  }

  const content = (
    <MessageResponseContext.Provider value={true}>
      <Box flexDirection="row" height={height} overflowY="hidden">
        <Box flexShrink={0}>
          <Text dimColor>  {MESSAGE_RESPONSE_PREFIX}  </Text>
        </Box>
        <Box flexShrink={1} flexGrow={1}>
          {children}
        </Box>
      </Box>
    </MessageResponseContext.Provider>
  );

  return content;
}

/**
 * Version without the indent prefix — used for assistant text that
 * should render inline with a dot indicator instead.
 */
export function MessageResponsePlain({ children }: { children: React.ReactNode }): React.ReactNode {
  const isNested = useContext(MessageResponseContext);

  if (isNested) {
    return <>{children}</>;
  }

  return (
    <MessageResponseContext.Provider value={true}>
      <Box flexShrink={1} flexGrow={1}>
        {children}
      </Box>
    </MessageResponseContext.Provider>
  );
}
