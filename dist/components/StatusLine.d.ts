/**
 * StatusLine — Minimal static status line for Cray Code REPL.
 *
 * No spinner animation, no typewriter effect — just a simple status label
 * that updates every 100ms (10fps) showing elapsed thinking time.
 * All tool progress and diff block rendering has been removed from
 * the dynamic zone entirely to eliminate flicker.
 */
import React from 'react';
interface Props {
    loading: boolean;
    verifying: boolean;
    cancelling: boolean;
    doneStats: {
        elapsed: number;
        tokens: number;
    } | null;
}
declare const _default: React.NamedExoticComponent<Props>;
export default _default;
//# sourceMappingURL=StatusLine.d.ts.map