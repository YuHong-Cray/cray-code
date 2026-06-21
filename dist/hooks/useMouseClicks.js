/**
 * useMouseClicks — SGR mouse event detection for Ink v5.
 *
 * Enables SGR (1006) mouse tracking on mount and parses click events
 * from within Ink's own useInput stream by tracking escape-seq residues.
 *
 * This avoids duelling stdin listeners: instead of adding a raw
 * stdin.on('data') handler (which conflicts with Ink's internal parser),
 * we let Ink break the escape sequence into individual key events and
 * then reassemble them in a tiny state machine.
 *
 * Usage:
 *   useInput((input, key) => {
 *     if (mouseFilter(input, key)) return; // consumed by mouse tracker
 *     // … normal input handling …
 *   });
 *
 * Enable mouse mode at mount time:
 *   useEffect(() => { enableSGRMouse(stdout); return () => disableSGRMouse(stdout); }, []);
 */
import { useRef, useEffect } from 'react';
/* stdout type from useStdout() — { write(s: string): void; columns?: number; rows?: number } */
// ─── SGR mouse mode management ────────────────────────────────────
export function enableSGRMouse(stdout) {
    if (stdout?.write)
        stdout.write('\x1b[?1000h\x1b[?1006h');
}
export function disableSGRMouse(stdout) {
    if (stdout?.write)
        stdout.write('\x1b[?1000l\x1b[?1006l');
}
export function useMouseClicks(onClick, enabled) {
    const onClickRef = useRef(onClick);
    onClickRef.current = onClick;
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    // Mutable state machine: stores partial mouse escape sequence
    const bufRef = useRef('');
    const timerRef = useRef();
    // Cleanup timer on unmount
    useEffect(() => {
        return () => { if (timerRef.current)
            clearTimeout(timerRef.current); };
    }, []);
    // Returns true if the (input, key) pair was consumed as a mouse event.
    return (input, key) => {
        if (!enabledRef.current)
            return false;
        const buf = bufRef.current;
        // ── In the middle of a potential mouse sequence ───────────
        if (buf === '\x1b' && input === '[') {
            bufRef.current += '[';
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = undefined;
            }
            return true;
        }
        if (buf === '\x1b[' && input === '<') {
            bufRef.current += '<';
            return true;
        }
        if (buf.startsWith('\x1b[<')) {
            if (/^[0-9;]$/.test(input)) {
                bufRef.current += input;
                return true;
            }
            if (input === 'M' || input === 'm') {
                const full = bufRef.current + input;
                bufRef.current = '';
                const m = full.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/);
                if (m) {
                    const buttons = parseInt(m[1], 10);
                    const col = parseInt(m[2], 10);
                    const row = parseInt(m[3], 10);
                    const isPress = m[4] === 'M';
                    if (isPress && (buttons & 3) === 0) {
                        onClickRef.current(col, row);
                    }
                }
                return true;
            }
            // Unexpected: flush buffer and let this char through
            bufRef.current = '';
        }
        // ── Lone ESC might be start of mouse sequence ─────────────
        if (key.escape && !input) {
            bufRef.current = '\x1b';
            // If no '[' follows within 30 ms, it's a real Escape key —
            // but we can't retroactively fire the Escape handler from here.
            // Instead, let the Escape go through (worse-case: input cleared
            // when clicking on buttons, which is acceptable since button
            // clicks require empty input anyway).
            timerRef.current = setTimeout(() => {
                if (bufRef.current === '\x1b')
                    bufRef.current = '';
            }, 30);
            return false; // let the existing Escape handler process it
        }
        // ── Any other input – clear buffer ──────────────────────
        if (buf)
            bufRef.current = '';
        return false;
    };
}
//# sourceMappingURL=useMouseClicks.js.map