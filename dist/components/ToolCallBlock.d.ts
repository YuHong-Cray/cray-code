/**
 * ToolCallBlock — renders a tool call and its result in the terminal.
 */
import React from 'react';
interface Props {
    toolName: string;
    input: Record<string, unknown>;
    status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
    result?: string;
    progress?: string;
}
export declare const ToolCallBlock: React.FC<Props>;
export {};
//# sourceMappingURL=ToolCallBlock.d.ts.map