/**
 * messages.ts — Message creation and extraction helpers.
 */

import type { Message } from '../types/message.js';

export function createUserMessage({ content }: { content: string }): Message {
  return {
    role: 'user',
    id: `u-${Date.now()}`,
    timestamp: Date.now(),
    content,
  };
}

export function extractTextContent(
  blocks: any[],
  separator = '\n',
): string {
  return blocks
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text ?? '')
    .join(separator);
}

/** Strip in-progress assistant message (no stop_reason yet) from the end */
export function stripInProgressAssistantMessage(messages: Message[]): Message[] {
  const last = messages.at(-1);
  if (last?.role === 'assistant' && (last as any).stopReason === null) {
    return messages.slice(0, -1);
  }
  return messages;
}

/** Get messages after the last compact boundary */
import { getMessagesAfterCompactBoundary } from './compactBoundary.js';

export { getMessagesAfterCompactBoundary };
