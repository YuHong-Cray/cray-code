/**
 * loadPluginCommands.ts — Plugin Command/Skill Loader for Cray Code.
 *
 * Mirrors Claude Code's plugin loading pattern: walks plugin directories
 * for .md files (commands) and SKILL.md files (skills), parses frontmatter,
 * and returns full Command objects with getPromptForCommand() callbacks.
 *
 * Plugin directory structure:
 *   .cray/plugins/<name>/
 *     manifest.json          — { name, version, description, ... }
 *     commands/              — *.md files = commands
 *     skills/                — <skill-name>/SKILL.md = skills
 *     mcp.json               — { servers: { ... } }
 *     hooks.js               — { onSessionStart, onSessionEnd, ... }
 */
import type { SkillInfo } from '../Tool.js';
export interface PluginManifest {
    name: string;
    version: string;
    description: string;
    author?: string;
    repository?: string;
    keywords?: string[];
    /** User-configurable options exposed to skill content as ${user_config.X} */
    userConfig?: Record<string, {
        type: string;
        default?: unknown;
        description?: string;
    }>;
    /** Additional command directories beyond commands/ */
    additionalCommandDirs?: string[];
    /** Additional skill directories beyond skills/ */
    additionalSkillDirs?: string[];
}
export interface PluginDefinition {
    manifest: PluginManifest;
    dir: string;
    /** Skills loaded from skills/ directories — become available to SkillTool */
    skills: SkillInfo[];
    /** Commands loaded from commands/ directories */
    commands: SkillInfo[];
    /** MCP server configs from mcp.json */
    mcpServers: Record<string, any>;
    enabled: boolean;
    isEnabled: () => boolean;
}
/**
 * Discover a single plugin from its directory.
 */
export declare function discoverPlugin(dirPath: string): PluginDefinition | null;
/**
 * Scan all known plugin directories and discover installed plugins.
 */
export declare function discoverAllPlugins(directories: string[]): PluginDefinition[];
//# sourceMappingURL=loadPluginCommands.d.ts.map