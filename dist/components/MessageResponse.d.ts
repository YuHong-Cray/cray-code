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
import React from 'react';
interface Props {
    children: React.ReactNode;
    /** Fixed height for the response row */
    height?: number;
}
export declare function MessageResponse({ children, height }: Props): React.ReactNode;
/**
 * Version without the indent prefix — used for assistant text that
 * should render inline with a dot indicator instead.
 */
export declare function MessageResponsePlain({ children }: {
    children: React.ReactNode;
}): React.ReactNode;
export {};
//# sourceMappingURL=MessageResponse.d.ts.map