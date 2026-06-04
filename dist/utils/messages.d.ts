/**
 * messages.ts — Message creation and extraction helpers.
 */
import type { Message } from '../types/message.js';
export declare function createUserMessage({ content }: {
    content: string;
}): Message;
export declare function extractTextContent(blocks: any[], separator?: string): string;
/** Strip in-progress assistant message (no stop_reason yet) from the end */
export declare function stripInProgressAssistantMessage(messages: Message[]): Message[];
/** Get messages after the last compact boundary */
import { getMessagesAfterCompactBoundary } from './compactBoundary.js';
export { getMessagesAfterCompactBoundary };
//# sourceMappingURL=messages.d.ts.map