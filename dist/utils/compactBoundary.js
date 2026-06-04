/**
 * compactBoundary.ts — Track compact boundary in message history.
 */
/**
 * Return messages after the last compact boundary marker.
 * For now, we return all messages since compact is not yet
 * integrated into the forked agent messaging path.
 */
export function getMessagesAfterCompactBoundary(messages) {
    // Find the last compact marker
    const lastCompactIndex = findLastIndex(messages, (m) => m.role === 'system' &&
        typeof m.content === 'string' &&
        m.content.includes('[COMPACT'));
    if (lastCompactIndex >= 0) {
        return messages.slice(lastCompactIndex + 1);
    }
    return messages;
}
function findLastIndex(arr, predicate) {
    for (let i = arr.length - 1; i >= 0; i--) {
        if (predicate(arr[i]))
            return i;
    }
    return -1;
}
//# sourceMappingURL=compactBoundary.js.map