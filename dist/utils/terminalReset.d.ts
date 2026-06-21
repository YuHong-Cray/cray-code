/**
 * terminalReset.ts — Restore terminal to a sane state after Cray Code exits.
 *
 * When Ink/a terminal app exits abruptly (process.exit), the terminal can be
 * left in raw mode with mouse tracking enabled. This causes mouse clicks to
 * emit escape sequences that appear as random characters on screen.
 *
 * This module sends ANSI escape codes to reset the terminal to normal mode.
 */
/**
 * Reset the terminal to normal (cooked) mode.
 *
 * Sends ANSI reset sequences to ensure the terminal exits raw mode,
 * disables mouse tracking, shows the cursor, and resets visual attributes.
 */
export declare function resetTerminal(): void;
//# sourceMappingURL=terminalReset.d.ts.map