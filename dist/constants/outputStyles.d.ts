/**
 * outputStyles.ts — Output style configuration system for Cray Code.
 *
 * Output styles modify the model's system prompt to change how it
 * communicates with the user. Styles are additive — they layer on top
 * of the base system prompt.
 *
 * Built-in styles:
 *   - Default: Standard efficient coding assistance
 *   - Explanatory: Adds educational insights about implementation choices
 *   - Learning: Interactive learning with hands-on code practice
 *
 * Referenced from Claude Code's constants/outputStyles.ts.
 */
export type OutputStyleName = 'default' | 'explanatory' | 'learning';
export interface OutputStyleConfig {
    name: string;
    description: string;
    /** Additional prompt text that replaces/extends the base system prompt */
    prompt: string;
    /** If true, keep the base coding instructions when applying this style */
    keepCodingInstructions?: boolean;
}
export declare const OUTPUT_STYLE_CONFIG: Record<OutputStyleName, OutputStyleConfig | null>;
/** Get the prompt for a given output style. Returns empty string for default. */
export declare function getOutputStylePrompt(style: OutputStyleName): string;
/** Get all available output style names */
export declare function getAvailableOutputStyles(): OutputStyleName[];
/** Check if an output style exists */
export declare function isValidOutputStyle(style: string): style is OutputStyleName;
/** Get human-readable description for a style */
export declare function getOutputStyleDescription(style: OutputStyleName): string;
//# sourceMappingURL=outputStyles.d.ts.map