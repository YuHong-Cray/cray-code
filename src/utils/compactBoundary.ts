/**
 * compactBoundary.ts — Track compact boundary in message history.
 */

import type { Message } from '../types/message.js';

/** Match any compact marker produced by the compaction paths. */
function isCompactMarker(m: Message): boolean {
  const content = m.content;
  if (typeof content === 'string') {
    return content.includes('[CONTEXT COMPACT');
  }
  if (Array.isArray(content)) {
    return content.some((c) => c.type === 'text' && (c.text ?? '').includes('[CONTEXT COMPACT'));
  }
  return false;
}

/**
 * Return messages after the last compact boundary marker.
 * Markers are matched by their `[CONTEXT COMPACT…]` content regardless of the
 * message role, since compaction inserts them as user messages.
 */
export function getMessagesAfterCompactBoundary(messages: Message[]): Message[] {
  const lastCompactIndex = findLastIndex(messages, isCompactMarker);
  if (lastCompactIndex >= 0) {
    return messages.slice(lastCompactIndex + 1);
  }
  return messages;
}

function findLastIndex<T>(arr: T[], predicate: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (predicate(arr[i])) return i;
  }
  return -1;
}
