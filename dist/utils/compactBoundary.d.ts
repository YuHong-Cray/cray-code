/**
 * compactBoundary.ts — Track compact boundary in message history.
 */
import type { Message } from '../types/message.js';
/**
 * Return messages after the last compact boundary marker.
 * For now, we return all messages since compact is not yet
 * integrated into the forked agent messaging path.
 */
export declare function getMessagesAfterCompactBoundary(messages: Message[]): Message[];
//# sourceMappingURL=compactBoundary.d.ts.map