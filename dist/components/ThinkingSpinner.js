import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
/**
 * ThinkingSpinner — Animated indicator shown during thinking/verification.
 *
 * Typewriter effect: cycles through "P", "Pr", "Pro", …, "Processing…"
 * character by character, left to right, then loops back.
 * Uses its own internal 120ms timer so it never re-renders the parent.
 */
import React, { useState, useEffect } from 'react';
import { Text, Box } from 'ink';
import { CRAY_THEME } from '../branding/theme.js';
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const BASE_TEXT = 'Processing…';
const TOTAL_CYCLES = BASE_TEXT.length + 5; // Full cycle: e.g. 15 frames
const ThinkingSpinner = ({ visible }) => {
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!visible) {
            setTick(0);
            return;
        }
        const iv = setInterval(() => setTick(t => t + 1), 120);
        return () => clearInterval(iv);
    }, [visible]);
    if (!visible)
        return null;
    const phase = tick % TOTAL_CYCLES;
    const spinner = SPINNER_FRAMES[tick % SPINNER_FRAMES.length];
    // Typewriter: reveal one more char each tick, loop back after full text + pause
    const charsShown = phase < BASE_TEXT.length ? phase + 1 : BASE_TEXT.length;
    const typewriterText = BASE_TEXT.slice(0, charsShown);
    return (_jsx(Box, { marginLeft: 2, marginBottom: 1, children: _jsxs(Text, { color: CRAY_THEME.dimmed, children: [spinner, " ", typewriterText] }) }));
};
export default React.memo(ThinkingSpinner);
//# sourceMappingURL=ThinkingSpinner.js.map