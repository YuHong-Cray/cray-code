/**
 * rawSpinner.ts — Raw terminal spinner using \r carriage return.
 *
 * Completely independent of Ink's virtual DOM to prevent Windows terminal ghosting.
 * Each write() overwrites the same line using carriage return, so there's
 * never a new line added — Ink's layout stays perfectly stable.
 */
/**
 * Start or update the spinner label.
 * If the spinner is already running, it updates the label in-place.
 * If stopped, it starts a new spinner.
 */
export declare function startSpinner(label: string): void;
/** Update spinner label while running. */
export declare function updateSpinner(label: string): void;
/** Stop the spinner and clear the line. */
export declare function stopSpinner(): void;
//# sourceMappingURL=rawSpinner.d.ts.map