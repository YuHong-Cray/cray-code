/**
 * terminalReset.ts — Restore terminal to a sane state after Cray Code exits.
 *
 * When Ink/a terminal app exits abruptly (process.exit), the terminal can be
 * left in raw mode with mouse tracking enabled. This causes mouse clicks to
 * emit escape sequences that appear as random characters on screen.
 *
 * This module sends ANSI escape codes to reset the terminal to normal mode.
 */
import { writeSync } from 'fs';
/**
 * Reset the terminal to normal (cooked) mode.
 *
 * Sends ANSI reset sequences to ensure the terminal exits raw mode,
 * disables mouse tracking, shows the cursor, and resets visual attributes.
 */
export function resetTerminal() {
    try {
        const fd = 1; // stdout
        writeSync(fd, '\x1b[?1000l'); // Basic mouse tracking
        writeSync(fd, '\x1b[?1002l'); // Button-event tracking
        writeSync(fd, '\x1b[?1003l'); // Any-event tracking
        writeSync(fd, '\x1b[?1006l'); // SGR mouse mode
        writeSync(fd, '\x1b[?1005l'); // UTF-8 mouse mode
        writeSync(fd, '\x1b[?1049l'); // Reset alternate screen buffer
        writeSync(fd, '\x1b[?25h'); // Show cursor
        writeSync(fd, '\x1b[0m'); // Reset SGR attributes
        // Restore stdin to non-raw mode
        try {
            if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
                process.stdin.setRawMode(false);
            }
        }
        catch { /* stdin may already be destroyed */ }
        writeSync(fd, '\n');
    }
    catch { /* best-effort */ }
}
//# sourceMappingURL=terminalReset.js.map