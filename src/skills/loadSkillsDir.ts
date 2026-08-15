/**
 * Disk-based Skill Loader for Cray Code.
 *
 * Skills are markdown files in .cray/skills/ directories.
 * Supports install, create, and auto-discovery.
 */

import { readdir, readFile, stat, writeFile, mkdir } from 'fs/promises';
import { join, extname, basename, dirname } from 'path';
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import type { SkillInfo } from '../Tool.js';

export interface DiskSkill {
  name: string;
  description: string;
  whenToUse?: string;
  path: string;
  content: string;
  baseDir?: string;
  allowedTools?: string[];
  model?: string;
  context?: 'inline' | 'fork';
}

// ─── Directory Discovery ────────────────────────────────────────────

export function getSkillDirectories(projectRoot?: string): string[] {
  const dirs: string[] = [];
  const userDir = join(homedir(), '.cray', 'skills');
  if (existsSync(userDir)) dirs.push(userDir);
  if (projectRoot) {
    const projDir = join(projectRoot, '.cray', 'skills');
    if (existsSync(projDir)) dirs.push(projDir);
  }
  return dirs;
}

// ─── Full Skill Loader ──────────────────────────────────────────────

export async function loadAllSkills(projectRoot?: string): Promise<SkillInfo[]> {
  const dirs = getSkillDirectories(projectRoot);
  const skills: SkillInfo[] = [];
  for (const dir of dirs) {
    const loaded = await loadSkillsFromDir(dir);
    skills.push(...loaded);
  }
  return skills;
}

/** Backward-compat alias */
export const loadDiskSkills = loadAllSkills;

export async function loadSkillsFromDir(dir: string): Promise<SkillInfo[]> {
  const skills: SkillInfo[] = [];
  try {
    const entries = await readdir(dir);
    for (const entry of entries) {
      const full = join(dir, entry);
      try {
        const st = await stat(full);
        // Flat .md file: use filename as skill name (e.g., my-skill.md → "my-skill")
        if (st.isFile() && extname(entry).toLowerCase() === '.md') {
          const content = await readFile(full, 'utf-8');
          const s = parseSkillMarkdown(entry, content, full);
          if (s) skills.push(s);
          continue;
        }
        // Directory: use directory name as skill name,
        // read the first .md file inside as the skill content.
        if (st.isDirectory()) {
          const sf = await readdir(full);
          for (const f of sf) {
            if (extname(f).toLowerCase() === '.md') {
              const p = join(full, f);
              try {
                const c = await readFile(p, 'utf-8');
                // Key fix: use directory name, not inner filename
                const s = parseSkillMarkdown(entry, c, p);
                if (s) skills.push(s);
              } catch { /* skip */ }
            }
          }
        }
      } catch { /* skip */ }
    }
  } catch { /* dir may not exist */ }
  return skills;
}

// ─── Install Skill ─────────────────────────────────────────────────

export async function installSkill(source: string, projectRoot?: string): Promise<{ success: boolean; message: string; skillName?: string }> {
  const destDir = join(projectRoot ?? homedir(), '.cray', 'skills');
  mkdirSync(destDir, { recursive: true, mode: 0o700 });

  // Source is a URL (e.g., GitHub repo path) — try to fetch it
  if (source.startsWith('http://') || source.startsWith('https://')) {
    try {
      const res = await fetch(source + '/raw/main/SKILL.md');
      if (res.ok) {
        const content = await res.text();
        const name = new URL(source).pathname.split('/').filter(Boolean).slice(-1)[0] || 'installed-skill';
        const skillDir = join(destDir, name);
        mkdirSync(skillDir, { recursive: true });
        writeFileSync(join(skillDir, 'SKILL.md'), content, 'utf-8');
        return { success: true, message: `Skill "${name}" installed from URL.`, skillName: name };
      }
    } catch { /* fall through */ }
    return { success: false, message: `Could not fetch skill from ${source}` };
  }

  // Source is a local path
  const abs = join(process.cwd(), source);
  if (!existsSync(abs)) {
    return { success: false, message: `Source not found: ${abs}` };
  }

  const name = basename(abs);
  const dest = join(destDir, name);
  copyDirSync(abs, dest);
  return { success: true, message: `Skill "${name}" installed to ${dest}`, skillName: name };
}

// ─── Create Skill ──────────────────────────────────────────────────

export function createSkill(name: string, destDir?: string): { success: boolean; message: string } {
  const dir = destDir ?? join(homedir(), '.cray', 'skills', name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const template = [
    '---',
    `description: "${name} — custom skill"`,
    'allowed_tools: [read, glob, grep, bash]',
    'context: inline',
    '---',
    '',
    `# ${name}`,
    '',
    '## Purpose',
    '',
    'Describe what this skill does and when it should be used.',
    '',
    '## Instructions',
    '',
    'These instructions are injected into the model\'s system prompt.',
    '',
    '## Allowed Tools',
    '',
    '`read` `glob` `grep` `bash`',
  ].join('\n');
  writeFileSync(join(dir, 'SKILL.md'), template, 'utf-8');
  return { success: true, message: `Skill "${name}" created at ${dir}/SKILL.md` };
}

// ─── Install from CrayHub / Skills Registry ───────────────────────

interface SkillRegistryEntry {
  name: string;
  description: string;
  author: string;
  url: string;
  version: string;
}

const SKILL_REGISTRY_URL = 'https://raw.githubusercontent.com/example/cray-skills/main/registry.json';

/** Fetch the Cray Skills registry (offline cache = built-in list). */
export function getBuiltInSkillRegistry(): SkillRegistryEntry[] {
  return [
    { name: 'code-review', description: 'Review code for bugs and quality issues.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'brainstorming', description: 'Brainstorm design approaches before implementing.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'debugging', description: 'Systematic debugging: reproduce, isolate, fix, verify.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'test-driven-development', description: 'Write tests first, then implement.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'frontend-design', description: 'Design and implement frontend UI components.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'writing-plans', description: 'Write detailed implementation plans.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'executing-plans', description: 'Execute approved implementation plans.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'systematic-debugging', description: 'Methodical debugging approach.', author: 'cray', url: 'builtin', version: '1.0.0' },
    { name: 'verification-before-completion', description: 'Verify changes work before reporting completion.', author: 'cray', url: 'builtin', version: '1.0.0' },
  ];
}

export async function fetchSkillRegistry(): Promise<SkillRegistryEntry[]> {
  try {
    const res = await fetch(SKILL_REGISTRY_URL);
    if (res.ok) return (await res.json()) as SkillRegistryEntry[];
  } catch { /* offline — use cache */ }
  return getBuiltInSkillRegistry();
}

// ─── Markdown Parser ───────────────────────────────────────────────

function parseSkillMarkdown(
  filename: string, content: string, filePath: string,
): SkillInfo | null {
  let name = basename(filename, '.md');
  let description = '', model: string | undefined;
  let allowedTools: string[] | undefined;
  let context: 'inline' | 'fork' | undefined;
  let whenToUse: string | undefined;
  let disableModelInvocation: boolean | undefined;
  let body = '';

  if (content.startsWith('---')) {
    // Require a closing delimiter on its own line; a broken frontmatter falls
    // back to treating the whole file as the skill body instead of dropping it.
    const endIdx = content.indexOf('\n---', 3);
    if (endIdx > 0) {
      body = content.slice(endIdx + 4).trim();
      for (const line of content.slice(3, endIdx).trim().split('\n')) {
        const ci = line.indexOf(':');
        if (ci < 0) continue;
        const k = line.slice(0, ci).trim().toLowerCase();
        const v = line.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
        switch (k) {
          case 'name': if (isValidSkillName(v)) name = v; break;
          case 'description': description = v; break;
          case 'model': model = v; break;
          case 'when_to_use':
          case 'when-to-use': whenToUse = v; break;
          case 'allowed_tools':
          case 'allowed-tools':
            allowedTools = parseAllowedTools(v);
            break;
          case 'context': if (v === 'inline' || v === 'fork') context = v; break;
          case 'disable_model_invocation':
          case 'disable-model-invocation':
            disableModelInvocation = v === 'true' || v === 'yes' || v === '1';
            break;
        }
      }
    } else {
      body = content.trim();
    }
  } else {
    body = content.trim();
  }

  if (!description) {
    description = body.split('\n')[0]?.replace(/^#+\s*/, '').trim() || name;
  }

  // Base directory for resolving skill-relative reference files.
  const baseDir = dirname(filePath);

  return {
    name,
    description,
    whenToUse,
    content: body,
    baseDir,
    allowedTools,
    model,
    context,
    disableModelInvocation,
    source: 'disk',
  };
}

/** Kebab-case / dotted skill names; used to accept a frontmatter `name`. */
function isValidSkillName(name: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name);
}

/** Parse an `allowed_tools` list, normalizing names to lowercase. */
function parseAllowedTools(v: string): string[] {
  return v
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((t) => t.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
}

export function discoverSkillDirsForPaths(paths: string[], projectRoot?: string): string[] {
  const dirs = new Set<string>();
  for (const p of paths) {
    let cur = p;
    while (cur && cur !== projectRoot) {
      const sd = join(cur, '.cray', 'skills');
      if (existsSync(sd)) dirs.add(sd);
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return [...dirs];
}

// ─── File System Helpers ───────────────────────────────────────────

function copyDirSync(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src)) {
    const s = join(src, entry), d = join(dest, entry);
    statSync(s).isDirectory() ? copyDirSync(s, d) : writeFileSync(d, readFileSync(s));
  }
}
