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

import { existsSync, readdirSync, readFileSync, statSync, lstatSync } from 'fs';
import { join, basename, dirname, extname, resolve, relative, isAbsolute } from 'path';
import type { SkillInfo } from '../Tool.js';

// ─── Plugin Manifest ──────────────────────────────────────────────────

export interface PluginManifest {
  name: string;
  version: string;
  description: string;
  author?: string;
  repository?: string;
  keywords?: string[];
  /** User-configurable options exposed to skill content as ${user_config.X} */
  userConfig?: Record<string, { type: string; default?: unknown; description?: string }>;
  /** Additional command directories beyond commands/ */
  additionalCommandDirs?: string[];
  /** Additional skill directories beyond skills/ */
  additionalSkillDirs?: string[];
  /** Explicit opt-in required before a plugin's hooks.js is executed. */
  hooks?: boolean;
}

// ─── Plugin Definition ────────────────────────────────────────────────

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

// ─── Markdown Discovery ───────────────────────────────────────────────

interface MarkdownFile {
  filePath: string;
  baseDir: string;
  frontmatter: Record<string, string>;
  content: string;
}

/**
 * Walk a directory recursively looking for .md files.
 * Stops at directories that contain their own SKILL.md (skill boundaries).
 */
function walkMarkdownDir(dirPath: string, baseDir: string): MarkdownFile[] {
  const files: MarkdownFile[] = [];

  if (!existsSync(dirPath)) return files;

  try {
    // Check if this directory is itself a skill (has SKILL.md)
    const skillMd = join(dirPath, 'SKILL.md');
    if (existsSync(skillMd)) {
      const content = readFileSync(skillMd, 'utf-8');
      const { frontmatter, body } = parseFrontmatter(content);
      files.push({ filePath: skillMd, baseDir: dirPath, frontmatter, content: body });
      // Don't descend further — treat as skill boundary
      return files;
    }

    for (const entry of readdirSync(dirPath)) {
      const full = join(dirPath, entry);
      try {
        // lstat (not stat) so a symlink is never followed into an infinite
        // recursion or outside the plugin directory.
        const st = lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) {
          // Recurse into subdirectories
          files.push(...walkMarkdownDir(full, baseDir));
        } else if (st.isFile() && extname(entry).toLowerCase() === '.md') {
          const content = readFileSync(full, 'utf-8');
          const { frontmatter, body } = parseFrontmatter(content);
          files.push({ filePath: full, baseDir, frontmatter, content: body });
        }
      } catch { /* skip unreadable */ }
    }
  } catch { /* dir may not exist */ }

  return files;
}

// ─── Frontmatter Parser ───────────────────────────────────────────────

function parseFrontmatter(raw: string): { frontmatter: Record<string, string>; body: string } {
  const frontmatter: Record<string, string> = {};
  let body = raw;

  if (raw.startsWith('---')) {
    const endIdx = raw.indexOf('---', 3);
    if (endIdx > 0) {
      body = raw.slice(endIdx + 3).trim();
      const fmBlock = raw.slice(3, endIdx).trim();
      for (const line of fmBlock.split('\n')) {
        const ci = line.indexOf(':');
        if (ci < 0) continue;
        const k = line.slice(0, ci).trim();
        const v = line.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
        frontmatter[k] = v;
      }
    }
  }

  return { frontmatter, body };
}

// ─── Plugin Command Loading ───────────────────────────────────────────

/**
 * Load all command/skill entries from a plugin's commands/ or skills/ directory.
 * Returns SkillInfo objects with full content.
 */
function loadPluginEntries(
  dirPath: string,
  pluginName: string,
  kind: 'command' | 'skill',
): SkillInfo[] {
  if (!existsSync(dirPath)) return [];

  const markdownFiles = walkMarkdownDir(dirPath, dirPath);
  const entries: SkillInfo[] = [];

  for (const file of markdownFiles) {
    const isSkill = basename(file.filePath).toLowerCase() === 'skill.md';

    // Determine the entry name
    let name: string;
    if (isSkill || kind === 'skill') {
      // For SKILL.md files, use the parent directory name
      name = basename(file.baseDir);
    } else {
      // For commands/*.md files, use filename without .md
      name = basename(file.filePath, '.md');
    }

    // Prepend plugin name namespace to avoid collisions
    const fullName = `${pluginName}:${name}`;

    // Parse frontmatter
    const fm = file.frontmatter;
    const description = fm.description
      || file.content.split('\n')[0]?.replace(/^#+\s*/, '').trim()
      || fullName;

    // Parse allowed tools
    let allowedTools: string[] | undefined;
    const rawTools = fm['allowed-tools'] ?? fm.allowed_tools;
    if (rawTools) {
      allowedTools = rawTools
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map(t => t.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    }

    // Parse context
    const context = fm.context === 'fork' ? 'fork' : fm.context === 'inline' ? 'inline' : undefined;

    // Substitute ${CLAUDE_PLUGIN_ROOT} in content
    let content = file.content;
    const pluginRoot = file.baseDir.replace(/\\/g, '/');
    content = content.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, pluginRoot);
    content = content.replace(/\$\{CRAY_PLUGIN_ROOT\}/g, pluginRoot);

    // Handle base directory header for skills
    if (kind === 'skill') {
      content = `Base directory for this skill: ${file.baseDir}\n\n${content}`;
    }

    entries.push({
      name: fullName,
      description,
      whenToUse: fm.when_to_use ?? fm['when-to-use'],
      content,
      baseDir: isSkill ? file.baseDir : undefined,
      allowedTools,
      model: fm.model,
      context: context as 'inline' | 'fork' | undefined,
      source: 'plugin',
      userInvocable: fm['user-invocable'] !== 'false',
      disableModelInvocation: fm['disable-model-invocation'] === 'true',
      argumentHint: fm['argument-hint'] ?? fm.argumentHint,
    });
  }

  return entries;
}

// ─── Plugin Discovery ─────────────────────────────────────────────────

/**
 * Discover a single plugin from its directory.
 */
export function discoverPlugin(dirPath: string): PluginDefinition | null {
  const manifestPath = join(dirPath, 'manifest.json');
  if (!existsSync(manifestPath)) return null;

  let manifest: PluginManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
  } catch {
    return null;
  }

  // Load skills
  const skillsDir = join(dirPath, 'skills');
  const skills = loadPluginEntries(skillsDir, manifest.name, 'skill');

  // Also load skills from additional directories (containment-checked so a
  // hostile manifest cannot escape the plugin directory).
  if (manifest.additionalSkillDirs) {
    for (const sd of manifest.additionalSkillDirs) {
      const full = containedDir(dirPath, sd);
      if (full !== null) skills.push(...loadPluginEntries(full, manifest.name, 'skill'));
    }
  }

  // Load commands
  const commandsDir = join(dirPath, 'commands');
  const commands = loadPluginEntries(commandsDir, manifest.name, 'command');

  if (manifest.additionalCommandDirs) {
    for (const cd of manifest.additionalCommandDirs) {
      const full = containedDir(dirPath, cd);
      if (full !== null) commands.push(...loadPluginEntries(full, manifest.name, 'command'));
    }
  }

  // Load MCP config
  let mcpServers: Record<string, any> = {};
  const mcpPath = join(dirPath, 'mcp.json');
  if (existsSync(mcpPath)) {
    try {
      mcpServers = JSON.parse(readFileSync(mcpPath, 'utf-8')).servers ?? {};
    } catch { /* invalid JSON */ }
  }

  return {
    manifest,
    dir: dirPath,
    skills,
    commands,
    mcpServers,
    enabled: true,
    isEnabled() { return this.enabled; },
  };
}

/**
 * Resolve a manifest-declared subdirectory against a plugin dir, returning the
 * resolved path only when it stays inside the plugin dir (no `..` or absolute
 * escape). Returns null for out-of-bounds paths.
 */
function containedDir(base: string, sub: string): string | null {
  const full = resolve(base, sub);
  const rel = relative(base, full);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return full;
  return null;
}

/**
 * Scan all known plugin directories and discover installed plugins.
 */
export function discoverAllPlugins(directories: string[]): PluginDefinition[] {
  const found: PluginDefinition[] = [];
  for (const dir of directories) {
    if (!existsSync(dir)) continue;
    try {
      for (const entry of readdirSync(dir)) {
        const pluginDir = join(dir, entry);
        if (!statSync(pluginDir).isDirectory()) continue;
        const plugin = discoverPlugin(pluginDir);
        if (plugin) found.push(plugin);
      }
    } catch { /* dir read error */ }
  }
  return found;
}
