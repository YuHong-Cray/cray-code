/**
 * ThinkingBlock — renders model thinking inline like Claude Code.
 *
 * Streaming mode:
 *   Thought for 3s
 *   最后一行思考内容不断更新...
 *
 * Finished (collapsed):
 *   Thought for 7s > 第一行思考内容
 */
import React from 'react';
interface Props {
    lastLine: string;
    /** Seconds elapsed while thinking */
    elapsed: number;
    /** If true, show nothing (thinking hasn't started) */
    started: boolean;
    /** Is this a finished (collapsible) historical block, or currently streaming? */
    finished: boolean;
    /** Seconds at completion time */
    completeElapsed?: number;
    /** First line captured at end, used for collapsed summary */
    firstLine?: string;
}
export declare const ThinkingBlock: React.FC<Props>;
export {};
//# sourceMappingURL=ThinkingBlock.d.ts.map