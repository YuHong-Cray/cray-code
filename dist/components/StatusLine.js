import { jsx as _jsx } from "react/jsx-runtime";
/**
 * StatusLine — Minimal static status line for Cray Code REPL.
 *
 * No spinner animation, no typewriter effect — just a simple status label
 * that updates every 100ms (10fps) showing elapsed thinking time.
 * All tool progress and diff block rendering has been removed from
 * the dynamic zone entirely to eliminate flicker.
 */
import React, { useEffect } from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
// ─── Component ─────────────────────────────────────────────────
const StatusLine = ({ loading, verifying, cancelling, doneStats }) => {
    const active = loading || verifying || cancelling;
    // Thinking timer: tracked internally so props never change (preserves React.memo)
    const thinkingStartRef = React.useRef(0);
    // Elapsed time in deciseconds (tenths of seconds) — updated every 100ms
    const [thinkingDs, setThinkingDs] = React.useState(0);
    const wasLoadingRef = React.useRef(false);
    // Track loading transitions to start/stop thinking timer
    if (loading && !wasLoadingRef.current) {
        thinkingStartRef.current = Date.now();
    }
    if (!loading && wasLoadingRef.current) {
        thinkingStartRef.current = 0;
    }
    wasLoadingRef.current = loading;
    // 100ms timer — updates elapsed deciseconds at 10fps for smooth countdown.
    // No spinner animation, just timer text refreshes.
    useEffect(() => {
        if (!active) {
            setThinkingDs(0);
            return;
        }
        const iv = setInterval(() => {
            if (thinkingStartRef.current > 0) {
                const elapsedMs = Date.now() - thinkingStartRef.current;
                setThinkingDs(Math.floor(elapsedMs / 100));
            }
        }, 100);
        return () => clearInterval(iv);
    }, [active]);
    // Build status text with 0.1s precision
    const statusText = (() => {
        if (cancelling)
            return 'Cancelling…';
        // Verifying code — only during verification phase
        if (verifying)
            return 'Verifying…';
        // Show final done stats (token count + elapsed) after completion
        if (!loading && doneStats) {
            const totalSec = Math.round(doneStats.elapsed / 1000);
            const mins = Math.floor(totalSec / 60);
            const secs = totalSec % 60;
            const elapsed = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
            return `Thinking ${doneStats.tokens} tokens  ${elapsed}`;
        }
        if (!loading)
            return '';
        if (thinkingDs > 0) {
            const totalSecs = thinkingDs / 10;
            const mins = Math.floor(totalSecs / 60);
            const secs = Math.floor(totalSecs % 60);
            const tenths = thinkingDs % 10;
            if (mins > 0) {
                return `Thinking ${mins}m ${secs}.${tenths}s`;
            }
            return `Thinking ${secs}.${tenths}s`;
        }
        return 'Thinking…';
    })();
    return (_jsx(Box, { height: 1, children: _jsx(Text, { color: CRAY_THEME.primary, children: active || doneStats ? `○ ${statusText}` : ' ' }) }));
};
export default React.memo(StatusLine);
//# sourceMappingURL=StatusLine.js.map