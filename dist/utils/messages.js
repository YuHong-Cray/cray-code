/**
 * messages.ts — Message creation and extraction helpers.
 */
export function createUserMessage({ content }) {
    return {
        role: 'user',
        id: `u-${Date.now()}`,
        timestamp: Date.now(),
        content,
    };
}
export function extractTextContent(blocks, separator = '\n') {
    return blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join(separator);
}
/** Strip in-progress assistant message (no stop_reason yet) from the end */
export function stripInProgressAssistantMessage(messages) {
    const last = messages.at(-1);
    if (last?.role === 'assistant' && last.stopReason === null) {
        return messages.slice(0, -1);
    }
    return messages;
}
/** Get messages after the last compact boundary */
import { getMessagesAfterCompactBoundary } from './compactBoundary.js';
export { getMessagesAfterCompactBoundary };
//# sourceMappingURL=messages.js.map