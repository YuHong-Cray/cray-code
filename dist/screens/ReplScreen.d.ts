/**
 * ReplScreen — React/Ink REPL for Cray Code.
 *
 * Features:
 *   - Streaming thinking display (collapsible "Thought for Xs" block)
 *   - Real-time tool call display with spinner
 *   - Up/Down arrow key history navigation
 *   - Clipboard paste support (text + image paths)
 *   - Escape to cancel, Ctrl+C to cancel or exit
 */
import React from 'react';
import type { CrayCode } from '../cray.js';
interface ReplScreenProps {
    cray: CrayCode;
    initialPrompt?: string;
    onForceRefresh?: () => void;
}
declare const ReplScreen: React.FC<ReplScreenProps>;
export default ReplScreen;
export declare function mountReplScreen(cray: CrayCode, initialPrompt?: string): {
    unmount: (error?: Error | number | null) => void;
};
//# sourceMappingURL=ReplScreen.d.ts.map