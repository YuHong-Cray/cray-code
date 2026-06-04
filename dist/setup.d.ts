/**
 * First-run Setup Wizard for Cray Code.
 *
 * Runs interactively the first time Cray Code is started (or via /setup command).
 * Prompts the user to:
 *  1. Pick an LLM provider
 *  2. Select a model
 *  3. Enter an API key (if needed)
 *  4. Optionally set a custom Base URL
 */
import { type CrayConfig } from './utils/configStore.js';
export interface SetupResult {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
}
/** Run the interactive setup wizard. Returns the resolved config. */
export declare function runFirstTimeSetup(cwd?: string): Promise<CrayConfig>;
/** Lightweight re-setup without the welcome banner. */
export declare function runReSetup(cwd?: string): Promise<CrayConfig>;
//# sourceMappingURL=setup.d.ts.map