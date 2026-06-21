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
import React from 'react';
import type { Message } from '../types/message.js';
interface Props {
    messages: Message[];
    /** Whether thinking blocks should be expanded */
    thinkingExpanded?: boolean;
    /** Show welcome header */
    showWelcome?: boolean;
    /** Welcome message content */
    welcomeMessage?: string;
}
export declare const Messages: React.FC<Props>;
export {};
//# sourceMappingURL=Messages.d.ts.map