/**
 * MessageRow — Unified message renderer.
 *
 * Delegates rendering to sub-components based on content block type.
 * Handles: text (Markdown), thinking (ThinkingBlock), tool_use (ToolCallBlock),
 * tool_result, and images.
 *
 * Claude Code pattern: components/MessageRow.tsx is a single renderer
 * that delegates to sub-renderers per block type.
 */
import React from 'react';
import type { Message } from '../types/message.js';
interface Props {
    message: Message;
    index: number;
    /** Whether thinking blocks should be expanded */
    thinkingExpanded?: boolean;
}
/**
 * Main MessageRow component.
 * Renders user and assistant messages with all content blocks.
 */
export declare const MessageRow: React.FC<Props>;
export {};
//# sourceMappingURL=MessageRow.d.ts.map