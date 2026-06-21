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
export declare function enableSGRMouse(stdout?: any): void;
export declare function disableSGRMouse(stdout?: any): void;
type ClickCallback = (col: number, row: number) => void;
export declare function useMouseClicks(onClick: ClickCallback, enabled: boolean): (input: string, key: {
    escape?: boolean;
}) => boolean;
export {};
//# sourceMappingURL=useMouseClicks.d.ts.map