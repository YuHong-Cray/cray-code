/**
 * rawSpinner.ts — Raw terminal spinner using \r carriage return.
 *
 * Completely independent of Ink's virtual DOM to prevent Windows terminal ghosting.
 * Each write() overwrites the same line using carriage return, so there's
 * never a new line added — Ink's layout stays perfectly stable.
 */
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
let intervalId = null;
let frame = 0;
let active = false;
/** Write to stderr using \r to overwrite the current line */
function write(text) {
    process.stderr.write('\r' + text + '\x1b[K');
}
/**
 * Start or update the spinner label.
 * If the spinner is already running, it updates the label in-place.
 * If stopped, it starts a new spinner.
 */
export function startSpinner(label) {
    if (!active) {
        active = true;
        frame = 0;
        const tick = () => {
            write(` ${SPINNER_FRAMES[frame % SPINNER_FRAMES.length]} ${label}`);
            frame++;
        };
        tick();
        intervalId = setInterval(tick, 100);
    }
    // If already running, subsequent calls just update the label
    // next tick() picks up the current `label` value
}
/** Update spinner label while running. */
export function updateSpinner(label) {
    if (!active)
        return;
    frame = 0;
    const tick = () => {
        write(` ${SPINNER_FRAMES[frame % SPINNER_FRAMES.length]} ${label}`);
        frame++;
    };
    if (intervalId)
        clearInterval(intervalId);
    tick();
    intervalId = setInterval(tick, 100);
}
/** Stop the spinner and clear the line. */
export function stopSpinner() {
    if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
    }
    if (active) {
        write(''); // Clear spinner line via \r + \x1b[K
    }
    active = false;
    frame = 0;
}
//# sourceMappingURL=rawSpinner.js.map