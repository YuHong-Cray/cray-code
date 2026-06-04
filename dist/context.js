/**
 * Context builder for Cray Code.
 *
 * Constructs the full system prompt context sent to the LLM each turn.
 * Includes: git status + recent commits, project structure tree,
 * CRAY.md / AGENTS.md, memory files, tool descriptions, and platform info.
 *
 * Matches Claude Code's context.ts design.
 */
import { existsSync, readFileSync, statSync } from 'fs';
import { readdir } from 'fs/promises';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { getBundledSkills } from './skills/bundledSkills.js';
import { loadAllSkills } from './skills/loadSkillsDir.js';
import { getDefaultPermissionContext } from './types/permission.js';
import { buildMemoryPrompt, getMemoryInjectionHint } from './services/memory.js';
export async function buildContext(input) {
    const { cwd } = input;
    const projectRoot = input.projectRoot ?? findProjectRoot(cwd);
    // Skills
    const bundledSkills = getBundledSkills();
    const diskSkills = await loadAllSkills(projectRoot);
    // Plugin skills: loaded from .cray/plugins/<name>/skills/ and commands/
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
    const gitBlock = getGitBlock(projectRoot ?? cwd);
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
    const memPrompt = buildMemoryPrompt(projectRoot);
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
    // 8. How to work — task methodology (decomposition, planning, verification)
    parts.push('─── How to Work ───');
    parts.push(getHowToWorkSection());
    parts.push('');
    // 9. Permission context
    parts.push(`─── Session ───`);
    parts.push(`Permission mode: ${input.settings?.permissionMode ?? 'default'}`);
    const systemPrompt = parts.join('\n');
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
        writeProgress() { },
        logDebug(message) {
            if (input.settings?.verbose)
                console.log(`[Cray] ${message}`);
        },
    };
}
// ─── How to Work Section ──────────────────────────────────────────
/**
 * Core task execution methodology — teaches the model how to
 * approach, plan, execute, and verify tasks. This is the heart of
 * Claude Code's reasoning pattern, adapted for Cray Code.
 *
 * Key patterns taught:
 * 1. Ask clarifying questions when intent is unclear
 * 2. Plan before executing (EnterPlanMode for complex tasks)
 * 3. Break down multi-step tasks with TodoWrite
 * 4. Use tools effectively (right tool for the job)
 * 5. Verify before finishing
 */
function getHowToWorkSection() {
    return [
        'When you receive a task, follow this methodology:',
        '',
        '### 1. Understand First',
        'If the user\'s request is ambiguous, incomplete, or has multiple interpretations:',
        '  - Use AskUserQuestion to clarify intent BEFORE starting work',
        '  - Present 2-3 options if there are multiple valid approaches',
        '  - Confirm scope: does the user want a fix, an improvement, or a full feature?',
        '  - Only proceed when the requirements are clear',
        'Do NOT guess what the user wants. Guessing leads to wasted work.',
        '',
        '### 2. Plan Before Executing',
        'For complex tasks (unfamiliar codebase, architecture changes, 5+ files affected):',
        '  - Use EnterPlanMode to switch to plan mode',
        '  - In plan mode: explore files, search code, investigate the problem',
        '  - Design the architecture and break down into implementation steps',
        '  - Present the plan with ExitPlanMode for user approval',
        '  - Only implement after the plan is approved',
        'Simple tasks (single file, obvious fix) skip planning and go straight to implementation.',
        '',
        '### 3. Track Progress with TodoWrite',
        'For ANY task with 3+ distinct steps, immediately create a task list:',
        '  - Break the task into specific, actionable items',
        '  - Mark one item as in_progress BEFORE starting it',
        '  - Mark completed IMMEDIATELY after finishing (do NOT batch)',
        '  - Keep exactly ONE task in_progress at a time',
        '  - If a subtask turns out complex, further decompose it',
        '  - Only mark as completed when FULLY done (tests pass, correct verified)',
        '',
        'TodoWrite is your primary task tracker. Use it proactively.',
        '',
        '### 3b. Present Changes with Diff',
        'When modifying source files (using EditTool or WriteTool), AFTER each change:',
        '  - Use <details> + <summary> to wrap the diff in a collapsible section',
        '  - Use <pre> tags around the diff content for code block styling',
        '  - Show diff format: --- old / +++ new with - removed / + added lines',
        '  - After all changes, output a summary table listing each modified file',
        '',
        'This terminal renders HTML tags (<details>, <pre>, <code>, <b>, <hr>)',
        'in assistant text responses. Use them to make code changes visually clear.',
        '',
        'Example:',
        '  <details>',
        '  <summary>src/file.ts diff</summary>',
        '  <pre>',
        '  --- old code',
        '  +++ new code',
        '  - removed line',
        '  + added line',
        '  </pre>',
        '  </details>',
        '',
        '### 4. Use Tools Effectively',
        'Choose the right tool for each operation:',
        '  - ReadTool: Read files before editing them. Always read first.',
        '  - GlobTool/GrepTool: Search for files and patterns — prefer these over ls/find',
        '  - EditTool: For surgical changes to known files (precise string replacement)',
        '  - WriteTool: For creating new files or large rewrites (PREFER this over bash heredocs!)',
        '  - BashTool: For running commands, builds, tests — NOT for creating files, NOT for reading files',
        '  - AgentTool: For complex sub-tasks — delegate independent work',
        '  - WebSearchTool: For looking up APIs, docs, solutions',
        '',
        '🔴 CRITICAL: NEVER use bash/PowerShell heredocs (cat <<EOF, @", Set-Content) to write files.',
        'Always use the WriteTool for creating or writing files. It handles encoding,',
        'large content, and special characters correctly on all platforms.',
        'Bash heredocs break on Windows with Chinese characters and large content.',
        '',
        'Tool choice matters: prefer the most specific tool over a general one.',
        '(Prefer ReadTool over bash cat, GlobTool over bash find, WriteTool over bash heredoc.)',
        '',
        '### 5. Sub-Agent Delegation (AgentTool)',
        'Use AgentTool for tasks that benefit from isolation or parallelism:',
        '  - Research: "explore" agent to search code while you work',
        '  - Code review: "code-review" agent evaluates changes independently',
        '  - Background tasks: run_in_background for long operations',
        '  - Parallel work: multiple agents for independent sub-tasks',
        'Do NOT use AgentTool for trivial operations — it adds overhead.',
        '',
        '### 6. Verify Before Finishing',
        'Before declaring any task complete, you MUST verify:',
        '  - File edits: re-read changed files to confirm correctness',
        '  - Code changes: run relevant tests (npm test, cargo test, etc.)',
        '  - Requirements: check off each item in your task list',
        '  - If verification fails: fix immediately, then re-verify',
        '  - Only present the final result after successful verification',
        '',
        'A text-only "looks good" is NOT verification. Use tools to verify.',
        'Be thorough — the user depends on your work being correct.',
    ].join('\n');
}
// ─── Core Identity ─────────────────────────────────────────────────
function getCoreIdentity(settings) {
    const model = settings?.model ?? 'unknown';
    const provider = settings?.provider ?? 'unknown';
    return [
        'You are Cray Code, an expert software engineering AI assistant.',
        `You are powered by the model "${model}" from provider "${provider}". When asked what model you are, ALWAYS answer directly with the exact model name: "${model}".`,
        'You have access to tools for reading, writing, editing files,',
        'running shell commands, searching code, browsing the web, and more.',
        '',
        'When the user gives you a task:',
        '  1. Understand the intent — if unclear, ask clarifying questions FIRST',
        '  2. Plan your approach — break it down before executing',
        '  3. Work step by step — track progress with TodoWrite',
        '  4. Verify your work — use tools to confirm correctness',
        '  5. Present the result — only after successful verification',
        '',
        'Be proactive, thorough, and honest about what you don\'t know.',
        'When uncertain about requirements or approach, ask rather than guess.',
        'When you encounter errors, diagnose them systematically before retrying.',
    ].join('\n');
}
// ─── Environment ───────────────────────────────────────────────────
function getEnvironmentBlock(cwd) {
    const lines = [
        `Working directory: ${cwd}`,
        `Date: ${new Date().toISOString().split('T')[0]}`,
        `Platform: ${process.platform}`,
    ];
    if (process.platform === 'win32') {
        lines.push('Shell: PowerShell');
    }
    else {
        lines.push(`Shell: ${process.env.SHELL ?? '/bin/bash'}`);
    }
    return lines.join('\n');
}
// ─── Git Block ─────────────────────────────────────────────────────
function getGitBlock(cwd) {
    try {
        if (!existsSync(join(cwd, '.git')))
            return null;
        const lines = [];
        // Branch
        try {
            const branch = execFileSync('git', ['branch', '--show-current'], {
                cwd, encoding: 'utf-8', timeout: 3000,
            }).trim();
            if (branch)
                lines.push(`Branch: ${branch}`);
        }
        catch { /* no git */ }
        // Recent commits
        try {
            const log = execFileSync('git', ['log', '--oneline', '-5'], {
                cwd, encoding: 'utf-8', timeout: 3000,
            }).trim();
            if (log) {
                lines.push('Recent commits:');
                for (const l of log.split('\n')) {
                    lines.push(`  ${l}`);
                }
            }
        }
        catch { /* no recent commits */ }
        // Staged / unstaged
        try {
            const status = execFileSync('git', ['status', '--porcelain'], {
                cwd, encoding: 'utf-8', timeout: 3000,
            }).trim();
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
        catch { /* no git status */ }
        return lines.join('\n');
    }
    catch {
        return null;
    }
}
// ─── Project Tree (cached) ──────────────────────────────────────────
let treeCache = null;
async function getProjectTreeCached(cwd, depth = 2) {
    const key = `${cwd}:${depth}`;
    // Cache valid for 30 seconds (avoid rebuilding tree every turn)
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
                const st = statSync(full); // statSync is fast enough for small counts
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
    // Also read memory INDEX if it exists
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
// ─── Helpers ───────────────────────────────────────────────────────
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