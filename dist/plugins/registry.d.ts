/**
 * Plugin System for Cray Code.
 *
 * Mirrors Claude Code's plugin architecture: plugins are directories under
 * .cray/plugins/<name>/ containing:
 *   manifest.json  — required: { name, version, description }
 *   commands/      — optional: *.md files = plugin commands
 *   skills/        — optional: <skill-name>/SKILL.md = plugin skills
 *   mcp.json       — optional: { servers: { ... } }
 *   hooks.js       — optional: { onSessionStart, onSessionEnd, ... }
 *
 * Plugins are auto-discovered at startup. Plugin skills/commands are
 * converted to SkillInfo objects and merged into the global skill list.
 *
 * Commands:
 *   /plugin list              — show installed plugins
 *   /plugin install <path>    — install a plugin from a local directory
 *   /plugin remove <name>     — remove an installed plugin
 *   /plugin enable <name>     — enable a disabled plugin
 *   /plugin disable <name>    — disable a plugin
 *   /plugin info <name>       — show plugin details
 */
import type { SkillInfo } from '../Tool.js';
import type { MCPServerConfig } from '../services/mcp/types.js';
import { discoverAllPlugins, type PluginDefinition, type PluginManifest } from '../services/loadPluginCommands.js';
export { discoverAllPlugins };
export type { PluginDefinition, PluginManifest };
export interface PluginHooks {
    onSessionStart?: () => Promise<void>;
    onSessionEnd?: () => Promise<void>;
    onMessage?: (message: string) => Promise<string>;
    onToolCall?: (toolName: string, input: unknown) => Promise<void>;
}
interface RegisteredPlugin extends PluginDefinition {
    hooks?: PluginHooks;
}
export declare function registerPlugin(plugin: RegisteredPlugin): void;
export declare function unregisterPlugin(name: string): boolean;
export declare function getEnabledPlugins(): RegisteredPlugin[];
export declare function getAllPlugins(): RegisteredPlugin[];
export declare function getPlugin(name: string): RegisteredPlugin | undefined;
/**
 * Get all skills from enabled plugins.
 * Plugin skills follow the same SkillInfo type as bundled/disk skills,
 * so they automatically appear in the SkillTool's available list and
 * the system prompt's skill listing.
 */
export declare function getPluginSkills(): SkillInfo[];
/**
 * Get all commands from enabled plugins.
 */
export declare function getPluginCommands(): SkillInfo[];
/**
 * Get MCP server configs from enabled plugins.
 * Prefixed with plugin name to avoid collisions: e.g. "myplugin::myserver"
 */
export declare function getPluginMCPServers(): Map<string, MCPServerConfig>;
export declare function executeSessionStartHooks(): Promise<void>;
export declare function executeSessionEndHooks(): Promise<void>;
/**
 * Load all installed plugins into the registry.
 * Called during CrayCode.initialize().
 */
export declare function loadAllPlugins(projectRoot?: string): Promise<RegisteredPlugin[]>;
/**
 * Reload all plugins (use after install/remove/enable/disable).
 */
export declare function reloadAllPlugins(projectRoot?: string): Promise<void>;
/**
 * Parse a plugin identifier string.
 * Supports three formats:
 *   - Local path:        ./my-plugin  or /absolute/path
 *   - Marketplace ref:   chrome-devtools-mcp@claude-plugins-official
 *   - Marketplace slash: claude-plugins-official/chrome-devtools-mcp
 *
 * Returns { type: 'local' | 'marketplace', name?, marketplace?, source, refPath? }
 */
export declare function parsePluginRef(source: string): {
    type: 'local' | 'marketplace';
    name?: string;
    marketplace?: string;
    displayName: string;
    localPath: string;
};
export declare function installPlugin(source: string, projectRoot?: string): {
    success: boolean;
    message: string;
    pluginName?: string;
};
export declare function removePlugin(name: string, projectRoot?: string): {
    success: boolean;
    message: string;
};
export declare function enablePlugin(name: string): {
    success: boolean;
    message: string;
};
export declare function disablePlugin(name: string): {
    success: boolean;
    message: string;
};
/**
 * Apply saved enable/disable state on startup.
 */
export declare function applyPluginState(): void;
//# sourceMappingURL=registry.d.ts.map