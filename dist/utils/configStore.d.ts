/**
 * ConfigStore — Persistent configuration for Cray Code.
 *
 * Reads/writes `.cray/settings.json` in the project directory.
 * Stores provider, model, API key, and preferences across sessions.
 */
export interface CrayConfig {
    /** LLM provider: 'anthropic' | 'openai' | 'ollama' | 'custom' */
    provider: string;
    /** Model name (e.g., 'claude-sonnet-4-6', 'gpt-4o', 'llama3.1') */
    model: string;
    /** API key for the provider */
    apiKey: string;
    /** Custom API base URL (for Ollama, vLLM, etc.) */
    baseUrl?: string;
    /** Permission mode */
    permissionMode: string;
    /** Max agent loop turns */
    maxTurns: number;
    /** Verbose logging */
    verbose: boolean;
    /** Whether setup has been completed */
    setupComplete: boolean;
}
export declare const DEFAULT_CONFIG: CrayConfig;
export declare const KNOWN_PROVIDERS: Record<string, {
    label: string;
    models: string[];
    defaultBaseUrl: string;
    needsApiKey: boolean;
    needsBaseUrl: boolean;
}>;
/** Load config from disk, merging with defaults */
export declare function loadConfig(cwd?: string): CrayConfig;
/** Save config to disk */
export declare function saveConfig(config: CrayConfig): void;
/** Check if setup has been completed */
export declare function isSetupComplete(cwd?: string): boolean;
/** Mask API key for display */
export declare function maskApiKey(key: string): string;
//# sourceMappingURL=configStore.d.ts.map