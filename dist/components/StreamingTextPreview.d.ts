/**
 * StreamingTextPreview — Live text streaming display during API response.
 *
 * Shows only complete lines (ending with \n). The currently-in-progress
 * line is hidden until a newline arrives, preventing visual jitter on
 * each character delta.
 *
 * Claude Code pattern: REPL.tsx:1473 — `visibleStreamingText`
 */
import React from 'react';
interface Props {
    text: string;
    /** Dim the streaming text vs final rendered text */
    dimmed?: boolean;
}
export declare const StreamingTextPreview: React.FC<Props>;
export {};
//# sourceMappingURL=StreamingTextPreview.d.ts.map