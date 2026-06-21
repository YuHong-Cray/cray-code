/**
 * StreamingToolUsePreview — Live tool input display during streaming.
 *
 * Shows tool name + partial JSON input as it arrives from the API.
 * Replaced by the final ToolCallBlock when the tool_end event fires.
 */
import React from 'react';
interface Props {
    toolName: string;
    partialInput: string;
}
export declare const StreamingToolUsePreview: React.FC<Props>;
export {};
//# sourceMappingURL=StreamingToolUsePreview.d.ts.map