/**
 * Context builder for Cray Code.
 *
 * Constructs the full system prompt context sent to the LLM each turn.
 * Includes: git status + recent commits, project structure tree,
 * CRAY.md / AGENTS.md, memory files, tool descriptions, and platform info.
 *
 * Matches Claude Code's context.ts design.
 */
import { existsSync, readFileSync } from 'fs';
import { readdir, stat } from 'fs/promises';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { ToolUseContext } from './Tool.js';

const execFileAsync = promisify(execFile);

export interface BuildContextInput {
  cwd: string;
  projectRoot?: string;
  settings?: {
    model?: string;
    provider?: string;
    apiKey?: string;
    baseUrl?: string;
    permissionMode?: string;
    maxTurns?: number;
    verbose?: boolean;
    [key: string]: unknown;
  };
}

export async function buildContext(input: BuildContextInput): Promise<ToolUseContext> {
  const { cwd } = input;
  const projectRoot = input.projectRoot ?? findProjectRoot(cwd);

  // Skills
  const { getBundledSkills } = await import('./skills/bundledSkills.js');
  const bundledSkills = getBundledSkills();

  // Plugin skills: loaded from .cray/plugins/<name>/skills/ and commands/
  const { loadDiskSkills } = await import('./skills/loadSkillsDir.js');
  const diskSkills = await loadDiskSkills(projectRoot || cwd);
  const { getPluginSkills, getPluginCommands } = await import('./plugins/registry.js');
  const pluginSkills = [...getPluginSkills(), ...getPluginCommands()];
  const allSkills = [...bundledSkills, ...diskSkills, ...pluginSkills];

  // System prompt parts
  const parts: string[] = [];

  // 1. Core identity
  parts.push(getCoreIdentity(input.settings));
  // 2. Environment info
  parts.push(getEnvironmentBlock(cwd));

  // 3. Git context (branch, recent commits, status)
  const gitBlock = await getGitBlock(projectRoot ?? cwd);
  if (gitBlock) {
    parts.push('─── Git Repository ───');
    parts.push(gitBlock);
  }

  // 4. Project structure
  const structure = await getProjectTreeCached(projectRoot ?? cwd);
  if (structure) {
    parts.push('─── Project Structure ───');
    parts.push(structure);
  }

  // 5. CRAY.md / AGENTS.md
  const md = getConfigMds(projectRoot ?? cwd);
  if (md.length) {
    parts.push('─── Project Instructions (CRAY.md) ───');
    for (const m of md) {
      parts.push(`[${m.file}]`);
      parts.push(m.content);
    }
  }

  // 6. Memory
  const { buildMemoryPrompt, getMemoryInjectionHint } = await import('./services/memory.js');
  const memPrompt = buildMemoryPrompt(projectRoot || cwd);
  if (memPrompt) {
    parts.push('─── Memory ───');
    parts.push(memPrompt);
    parts.push(getMemoryInjectionHint());
  }

  // 7. Permission context
  parts.push(`─── Session ───`);
  parts.push(`Permission mode: ${input.settings?.permissionMode ?? 'default'}`);

  // 8. Available skills catalog — model-facing list so the model never has to
  //    guess skill names. Mirrors DeepSeek Harness's `<available_skills>` frame.
  const modelInvocableSkills = allSkills.filter((s) => s.disableModelInvocation !== true);
  if (modelInvocableSkills.length > 0) {
    parts.push('<system-reminder>');
    parts.push('A skill is a reusable set of task-specific instructions. The following skills are available in this session:');
    parts.push('<available_skills>');
    for (const s of modelInvocableSkills) {
      const description = (s.description ?? '').replace(/\s+/g, ' ').trim();
      const when = s.whenToUse ? ` (Use when: ${s.whenToUse.replace(/\s+/g, ' ').trim()})` : '';
      parts.push(`- \`${s.name}\`: ${description}${when}`);
    }
    parts.push('</available_skills>');
    parts.push('If the user names a skill, or the task clearly matches a skill\'s description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions.');
    parts.push('</system-reminder>');
  }

  const { getDefaultPermissionContext } = await import('./types/permission.js');

  return {
    cwd,
    permissionContext: getDefaultPermissionContext(),
    abortSignal: new AbortController().signal,
    mcpClients: new Map(),
    availableSkills: allSkills,
    agentDefinitions: [],
    systemPromptParts: parts,
    messages: [],
    planMode: false,
    modelConfig: {
      provider: input.settings?.provider ?? 'deepseek',
      model: input.settings?.model ?? 'deepseek-v4-flash',
      maxTokens: input.settings?.maxTurns ? input.settings.maxTurns * 2000 : 8192,
      thinkingEnabled: true,
      apiKey: input.settings?.apiKey ?? '',
      baseUrl: input.settings?.baseUrl ?? '',
    },
    writeProgress(_data: unknown) {},
    logDebug(message: string) {
      if (input.settings?.verbose) console.log(`[Cray] ${message}`);
    },
  };
}

function getCoreIdentity(settings?: { model?: string; provider?: string }): string {
  const model = settings?.model ?? 'unknown';
  const provider = settings?.provider ?? 'unknown';
  return [
    'You are Cray Code, an expert software engineering AI assistant.',
    `You are powered by the model "${model}" from provider "${provider}". When asked what model you are, ALWAYS answer directly with the exact model name: "${model}".`,
    'You have access to tools for reading, writing, editing files,',
    'running shell commands, searching code, browsing the web, and more.',
    '',
    '### CORE RULES',
    'For TASK requests → Use tools IMMEDIATELY. Never describe intent without acting.',
    'For CHAT → Answer directly with text. No tools needed.',
    'NEVER write "I will..." without following up with actual tool use.',
    '',
    '### Token Efficiency',
    'Be concise. Do NOT re-read files you already read. Use glob/grep not Read-all.',
    '',
    '### Tools',
    'Read: file contents  Write: create files  Edit: modify files',
    'Bash: run commands  Glob: find files  Grep: search text  TodoWrite: task list',
    '',
    '### End of Task',
    'When the task is complete, summarize what you did in 1-2 concise lines.',
    'Include: what files were changed, what commands were run, the outcome.',
    'Do NOT list every tool call — just the results. Use natural language.',
  ].join('\n');
}

// ─── Environment ────────────────────────────────────────────────────────

function getEnvironmentBlock(cwd: string): string {
  const lines = [
    `Working directory: ${cwd}`,
    `Date: ${new Date().toISOString().split('T')[0]}`,
    `Platform: ${process.platform}`,
  ];
  if (process.platform === 'win32') {
    lines.push('Shell: bash (use Unix shell syntax)');
  } else {
    lines.push(`Shell: ${process.env.SHELL ?? '/bin/bash'}`);
  }
  return lines.join('\n');
}

// ─── Git Block (async + parallel) ───────────────────────────────────────

async function getGitBlock(cwd: string): Promise<string | null> {
  try {
    if (!existsSync(join(cwd, '.git'))) return null;

    // Run git commands in parallel for speed
    const [branchResult, logResult, statusResult] = await Promise.allSettled([
      execFileAsync('git', ['branch', '--show-current'], { cwd, encoding: 'utf-8', timeout: 3000 }),
      execFileAsync('git', ['log', '--oneline', '-3'], { cwd, encoding: 'utf-8', timeout: 3000 }),
      execFileAsync('git', ['status', '--porcelain'], { cwd, encoding: 'utf-8', timeout: 3000 }),
    ]);

    const lines: string[] = [];

    if (branchResult.status === 'fulfilled') {
      const branch = branchResult.value.stdout.trim();
      if (logResult.status === 'fulfilled') {
        const log = logResult.value.stdout.trim();
        lines.push(log ? `Branch: ${branch} · ${log.split('\n')[0]}` : `Branch: ${branch}`);
      } else if (branch) {
        lines.push(`Branch: ${branch}`);
      }
    }

    if (statusResult.status === 'fulfilled') {
      const status = statusResult.value.stdout.trim();
      if (status) {
        const sl = status.split('\n').filter(Boolean);
        const staged = sl.filter((l) => l[0] !== ' ' && l[1] !== '?');
        const unstaged = sl.filter((l) => l[0] === ' ' && l[1] !== ' ');
        const untracked = sl.filter((l) => l.startsWith('??'));
        const parts: string[] = [];
        if (staged.length) parts.push(`+${staged.length} staged`);
        if (unstaged.length) parts.push(`~${unstaged.length} modified`);
        if (untracked.length) parts.push(`?${untracked.length} untracked`);
        lines.push(parts.length ? parts.join(', ') : 'clean');
      } else {
        lines.push('clean');
      }
    }

    return lines.join('\n');
  } catch {
    return null;
  }
}

// ─── Project Tree (cached) ─────────────────────────────────────────────

interface TreeCacheEntry { key: string; value: string | null }
let treeCache: TreeCacheEntry | null = null;

async function getProjectTreeCached(cwd: string, depth = 1): Promise<string | null> {
  const key = `${cwd}:${depth}`;
  if (treeCache && treeCache.key === key) return treeCache.value;
  const result = await getProjectTree(cwd, depth);
  treeCache = { key, value: result };
  return result;
}

async function getProjectTree(cwd: string, depth = 2): Promise<string | null> {
  try {
    const lines = await walkDirAsync(cwd, cwd, depth, 0);
    return lines.length > 0 ? lines.slice(0, 50).join('\n') : null;
  } catch {
    return null;
  }
}

async function walkDirAsync(base: string, dir: string, maxDepth: number, currentDepth: number): Promise<string[]> {
  if (currentDepth >= maxDepth) return [];
  const skip = new Set(['node_modules', '.git', 'dist', '.next', '__pycache__', '.venv', 'vendor', 'target']);
  const result: string[] = [];
  try {
    const entries = (await readdir(dir)).filter((e) => !e.startsWith('.') || e === '.cray');
    for (const entry of entries.slice(0, 25)) {
      const full = join(dir, entry);
      const prefix = '  '.repeat(currentDepth);
      try {
        const st = await stat(full);
        if (st.isDirectory() && !skip.has(entry)) {
          result.push(`${prefix}  ${entry}/`);
          result.push(...await walkDirAsync(base, full, maxDepth, currentDepth + 1));
        } else if (st.isFile()) {
          result.push(`${prefix}  ${entry}`);
        }
      } catch { /* skip */ }
    }
  } catch { /* skip */ }
  return result;
}

function getConfigMds(cwd: string): Array<{ file: string; content: string }> {
  const candidates = ['CRAY.md', 'CLAUDE.md', 'AGENTS.md'];
  const results: Array<{ file: string; content: string }> = [];
  const memIndex = join(cwd, '.cray', 'memory', 'MEMORY.md');
  if (existsSync(memIndex)) {
    try {
      results.push({ file: 'MEMORY.md', content: readFileSync(memIndex, 'utf-8').slice(0, 1500) });
    } catch { /* skip */ }
  }
  for (const file of candidates) {
    const fp = join(cwd, file);
    if (existsSync(fp)) {
      try {
        results.push({ file, content: readFileSync(fp, 'utf-8').slice(0, 1500) });
      } catch { /* skip */ }
    }
  }
  return results;
}

// ─── Helpers ──────────────────────────────────────────────────────────

function findProjectRoot(start: string): string | undefined {
  let cur = start;
  const indicators = ['.git', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml'];
  while (cur && cur !== '/') {
    if (indicators.some((i) => existsSync(join(cur, i)))) return cur;
    const parent = cur.split('/').slice(0, -1).join('/') || '/';
    if (parent === cur) break;
    cur = parent;
  }
  return undefined;
}
