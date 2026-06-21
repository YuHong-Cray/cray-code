/**
 * MessageTimestamp — Displays model name and timestamp for assistant messages.
 *
 * Shown in transcript mode or when viewing message details.
 * Format: "model · HH:MM" right-aligned in dimmed color.
 *
 * Referenced from Claude Code's MessageTimestamp.tsx and MessageModel.tsx.
 */
import React from 'react';
interface Props {
    model?: string;
    timestamp?: number;
    /** Show timestamp even when not in transcript mode */
    alwaysShow?: boolean;
}
export declare const MessageTimestamp: React.FC<Props>;
export {};
//# sourceMappingURL=MessageTimestamp.d.ts.map