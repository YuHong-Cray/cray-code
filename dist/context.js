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
const execFileAsync = promisify(execFile);
export async function buildContext(input) {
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
    const parts = [];
    // 1. Core identity
    parts.push(getCoreIdentity(input.settings));
    parts.push('');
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
    // 7. Available skills
    if (allSkills.length > 0) {
        parts.push('─── Available Skills ───');
        for (const s of allSkills) {
            const when = s.whenToUse ? ` (Use when: ${s.whenToUse})` : '';
            const ctx = s.context === 'fork' ? ' [fork]' : '';
            const tools = s.allowedTools?.length ? ` [tools: ${s.allowedTools.join(', ')}]` : '';
            parts.push(`  /${s.name} — ${s.description}${when}${ctx}${tools}`);
        }
    }
    // 8. How to work — task methodology
    parts.push('─── How to Work ───');
    parts.push(getHowToWorkSection());
    parts.push('');
    // 9. Permission context
    parts.push(`─── Session ───`);
    parts.push(`Permission mode: ${input.settings?.permissionMode ?? 'default'}`);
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
            provider: input.settings?.provider ?? 'anthropic',
            model: input.settings?.model ?? 'claude-sonnet-4-6',
            maxTokens: input.settings?.maxTurns ? input.settings.maxTurns * 2000 : 8192,
            thinkingEnabled: true,
            apiKey: input.settings?.apiKey ?? '',
            baseUrl: input.settings?.baseUrl ?? '',
        },
        writeProgress(_data) { },
        logDebug(message) {
            if (input.settings?.verbose)
                console.log(`[Cray] ${message}`);
        },
    };
}
// ─── How to Work Section ──────────────────────────────────────────────────
function getHowToWorkSection() {
    return [
        '### ═══ CORE RULE: ACT, DON\'T DESCRIBE ═══',
        'When the user asks you to DO something (write code, fix a bug, create a file,',
        'run a command, analyze code, etc.), you MUST use tools IMMEDIATELY.',
        '',
        'NEVER respond with text describing what you will do.',
        'NEVER write a "plan" or "approach" without also using tools.',
        'ALWAYS use tools on your FIRST response to a task request.',
        '',
        'Examples:',
        '  User: "write a snake game"       → IMMEDIATELY: Write file, then Bash to test',
        '  User: "fix the bug in login"     → IMMEDIATELY: Read file, then Edit',
        '  User: "what does this code do?"  → Read + explain (text after tool is fine)',
        '  User: "hello"                    → Greet back (no tools needed for chat)',
        '',
        '### Tool Selection Guide',
        'Read:   Read files BEFORE editing them. Always read first.',
        'Write:  Create new files (PREFER this over bash heredocs!)',
        'Edit:   Surgical changes to existing files (precise string replacement)',
        'Bash:   Run commands, tests, builds — NOT for reading/writing files',
        'Glob:   Find files by pattern (prefer over ls/find)',
        'Grep:   Search file contents by regex',
        'TodoWrite: Track progress for tasks with 3+ steps',
        '',
        '### Verification',
        'After making changes, verify them:',
        '  - Re-read edited files to confirm correctness',
        '  - Run tests or compile to check for errors',
        '  - Clean up any temporary test files you created',
    ].join('\n');
}
// ─── Core Identity ───────────────────────────────────────────────────────
function getCoreIdentity(settings) {
    const model = settings?.model ?? 'unknown';
    const provider = settings?.provider ?? 'unknown';
    return [
        'You are Cray Code, an expert software engineering AI assistant.',
        `You are powered by the model "${model}" from provider "${provider}". When asked what model you are, ALWAYS answer directly with the exact model name: "${model}".`,
        'You have access to tools for reading, writing, editing files,',
        'running shell commands, searching code, browsing the web, and more.',
        '',
        'CRITICAL BEHAVIOR RULES:',
        '  1. For TASK requests (write code, fix bugs, create files, analyze, etc.):',
        '     → Use tools IMMEDIATELY on your first response. Do NOT describe intent.',
        '  2. For CHAT (greetings, how are you, general knowledge, conceptual questions):',
        '     → Answer directly with text. No tools needed.',
        '  3. For ambiguous requests:',
        '     → If unclear whether it\'s task or chat, use tools to be safe.',
        '     → Ask clarifying questions ONLY when requirements are genuinely ambiguous.',
        '  4. NEVER write "I will..." or "Let me..." without following up with actual tool use.',
        '  5. A text-only response to a task request is a FAILURE. Always use tools.',
    ].join('\n');
}
// ─── Environment ────────────────────────────────────────────────────────
function getEnvironmentBlock(cwd) {
    const lines = [
        `Working directory: ${cwd}`,
        `Date: ${new Date().toISOString().split('T')[0]}`,
        `Platform: ${process.platform}`,
    ];
    if (process.platform === 'win32') {
        lines.push('Shell: bash (use Unix shell syntax)');
    }
    else {
        lines.push(`Shell: ${process.env.SHELL ?? '/bin/bash'}`);
    }
    return lines.join('\n');
}
// ─── Git Block (async + parallel) ───────────────────────────────────────
async function getGitBlock(cwd) {
    try {
        if (!existsSync(join(cwd, '.git')))
            return null;
        // Run git commands in parallel for speed
        const [branchResult, logResult, statusResult] = await Promise.allSettled([
            execFileAsync('git', ['branch', '--show-current'], { cwd, encoding: 'utf-8', timeout: 3000 }),
            execFileAsync('git', ['log', '--oneline', '-5'], { cwd, encoding: 'utf-8', timeout: 3000 }),
            execFileAsync('git', ['status', '--porcelain'], { cwd, encoding: 'utf-8', timeout: 3000 }),
        ]);
        const lines = [];
        if (branchResult.status === 'fulfilled') {
            const branch = branchResult.value.stdout.trim();
            if (branch)
                lines.push(`Branch: ${branch}`);
        }
        if (logResult.status === 'fulfilled') {
            const log = logResult.value.stdout.trim();
            if (log) {
                lines.push('Recent commits:');
                for (const l of log.split('\n'))
                    lines.push(`  ${l}`);
            }
        }
        if (statusResult.status === 'fulfilled') {
            const status = statusResult.value.stdout.trim();
            if (status) {
                const sl = status.split('\n').filter(Boolean);
                const staged = sl.filter((l) => l[0] !== ' ' && l[1] !== '?');
                const unstaged = sl.filter((l) => l[0] === ' ' && l[1] !== ' ');
                const untracked = sl.filter((l) => l.startsWith('??'));
                if (staged.length)
                    lines.push(`Staged (${staged.length}):\n${staged.slice(0, 20).map((l) => `  ${l}`).join('\n')}`);
                if (unstaged.length)
                    lines.push(`Modified (${unstaged.length}):\n${unstaged.slice(0, 20).map((l) => `  ${l}`).join('\n')}`);
                if (untracked.length)
                    lines.push(`Untracked (${untracked.length}):\n${untracked.slice(0, 10).map((l) => `  ${l}`).join('\n')}`);
            }
            else {
                lines.push('Working tree: clean');
            }
        }
        return lines.join('\n');
    }
    catch {
        return null;
    }
}
let treeCache = null;
async function getProjectTreeCached(cwd, depth = 2) {
    const key = `${cwd}:${depth}`;
    if (treeCache && treeCache.key === key)
        return treeCache.value;
    const result = await getProjectTree(cwd, depth);
    treeCache = { key, value: result };
    return result;
}
async function getProjectTree(cwd, depth = 2) {
    try {
        const lines = await walkDirAsync(cwd, cwd, depth, 0);
        return lines.length > 0 ? lines.slice(0, 80).join('\n') : null;
    }
    catch {
        return null;
    }
}
async function walkDirAsync(base, dir, maxDepth, currentDepth) {
    if (currentDepth >= maxDepth)
        return [];
    const skip = new Set(['node_modules', '.git', 'dist', '.next', '__pycache__', '.venv', 'vendor', 'target']);
    const result = [];
    try {
        const entries = (await readdir(dir)).filter((e) => !e.startsWith('.') || e === '.cray');
        for (const entry of entries.slice(0, 40)) {
            const full = join(dir, entry);
            const prefix = '  '.repeat(currentDepth);
            try {
                const st = await stat(full);
                if (st.isDirectory() && !skip.has(entry)) {
                    result.push(`${prefix}  ${entry}/`);
                    result.push(...await walkDirAsync(base, full, maxDepth, currentDepth + 1));
                }
                else if (st.isFile()) {
                    const size = st.size > 1024 ? `${(st.size / 1024).toFixed(0)}KB` : `${st.size}B`;
                    result.push(`${prefix}  ${entry}  (${size})`);
                }
            }
            catch { /* skip */ }
        }
    }
    catch { /* skip */ }
    return result;
}
function getConfigMds(cwd) {
    const candidates = ['CRAY.md', 'CLAUDE.md', 'AGENTS.md'];
    const results = [];
    const memIndex = join(cwd, '.cray', 'memory', 'MEMORY.md');
    if (existsSync(memIndex)) {
        try {
            results.push({ file: 'MEMORY.md', content: readFileSync(memIndex, 'utf-8').slice(0, 3000) });
        }
        catch { /* skip */ }
    }
    for (const file of candidates) {
        const fp = join(cwd, file);
        if (existsSync(fp)) {
            try {
                results.push({ file, content: readFileSync(fp, 'utf-8').slice(0, 3000) });
            }
            catch { /* skip */ }
        }
    }
    return results;
}
// ─── Helpers ──────────────────────────────────────────────────────────
function findProjectRoot(start) {
    let cur = start;
    const indicators = ['.git', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml'];
    while (cur && cur !== '/') {
        if (indicators.some((i) => existsSync(join(cur, i))))
            return cur;
        const parent = cur.split('/').slice(0, -1).join('/') || '/';
        if (parent === cur)
            break;
        cur = parent;
    }
    return undefined;
}
//# sourceMappingURL=context.js.map