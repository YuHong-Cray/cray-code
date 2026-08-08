/**
 * Disk-based Skill Loader for Cray Code.
 *
 * Skills are markdown files in .cray/skills/ directories.
 * Supports install, create, and auto-discovery.
 */
import { readdir, readFile, stat } from 'fs/promises';
import { join, extname, basename, dirname } from 'path';
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
// ─── Directory Discovery ────────────────────────────────────────────
export function getSkillDirectories(projectRoot) {
    const dirs = [];
    const userDir = join(homedir(), '.cray', 'skills');
    if (existsSync(userDir))
        dirs.push(userDir);
    if (projectRoot) {
        const projDir = join(projectRoot, '.cray', 'skills');
        if (existsSync(projDir))
            dirs.push(projDir);
    }
    return dirs;
}
// ─── Full Skill Loader ──────────────────────────────────────────────
export async function loadAllSkills(projectRoot) {
    const dirs = getSkillDirectories(projectRoot);
    const skills = [];
    for (const dir of dirs) {
        const loaded = await loadSkillsFromDir(dir);
        skills.push(...loaded);
    }
    return skills;
}
/** Backward-compat alias */
export const loadDiskSkills = loadAllSkills;
export async function loadSkillsFromDir(dir) {
    const skills = [];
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
                    if (s)
                        skills.push(s);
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
                                if (s)
                                    skills.push(s);
                            }
                            catch { /* skip */ }
                        }
                    }
                }
            }
            catch { /* skip */ }
        }
    }
    catch { /* dir may not exist */ }
    return skills;
}
// ─── Install Skill ─────────────────────────────────────────────────
export async function installSkill(source, projectRoot) {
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
        }
        catch { /* fall through */ }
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
export function createSkill(name, destDir) {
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
const SKILL_REGISTRY_URL = 'https://raw.githubusercontent.com/example/cray-skills/main/registry.json';
/** Fetch the Cray Skills registry (offline cache = built-in list). */
export function getBuiltInSkillRegistry() {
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
export async function fetchSkillRegistry() {
    try {
        const res = await fetch(SKILL_REGISTRY_URL);
        if (res.ok)
            return (await res.json());
    }
    catch { /* offline — use cache */ }
    return getBuiltInSkillRegistry();
}
// ─── Markdown Parser ───────────────────────────────────────────────
function parseSkillMarkdown(filename, content, filePath) {
    const name = basename(filename, '.md');
    let description = '', model;
    let allowedTools;
    let context;
    let whenToUse;
    let body = '';
    if (content.startsWith('---')) {
        const endIdx = content.indexOf('---', 3);
        if (endIdx > 0) {
            body = content.slice(endIdx + 3).trim();
            for (const line of content.slice(3, endIdx).trim().split('\n')) {
                const ci = line.indexOf(':');
                if (ci < 0)
                    continue;
                const k = line.slice(0, ci).trim();
                const v = line.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
                switch (k) {
                    case 'description':
                        description = v;
                        break;
                    case 'model':
                        model = v;
                        break;
                    case 'when_to_use':
                        whenToUse = v;
                        break;
                    case 'allowed_tools':
                    case 'allowed-tools':
                        allowedTools = v.replace(/^\[|\]$/g, '').split(',').map(t => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
                        break;
                    case 'context':
                        if (v === 'inline' || v === 'fork')
                            context = v;
                        break;
                }
            }
        }
    }
    else {
        body = content.trim();
    }
    if (!description) {
        description = body.split('\n')[0]?.replace(/^#+\s*/, '').trim() || name;
    }
    // Extract base directory from file path
    const baseDir = filePath ? filePath.slice(0, filePath.lastIndexOf('/') !== -1 ? filePath.lastIndexOf('/') : filePath.lastIndexOf('\\')).replace(/[/\\]SKILL\.md$/i, '') : undefined;
    return { name, description, whenToUse, content: body, baseDir, allowedTools, model, context, source: 'disk' };
}
export function discoverSkillDirsForPaths(paths, projectRoot) {
    const dirs = new Set();
    for (const p of paths) {
        let cur = p;
        while (cur && cur !== projectRoot) {
            const sd = join(cur, '.cray', 'skills');
            if (existsSync(sd))
                dirs.add(sd);
            const parent = dirname(cur);
            if (parent === cur)
                break;
            cur = parent;
        }
    }
    return [...dirs];
}
// ─── File System Helpers ───────────────────────────────────────────
function copyDirSync(src, dest) {
    mkdirSync(dest, { recursive: true });
    for (const entry of readdirSync(src)) {
        const s = join(src, entry), d = join(dest, entry);
        statSync(s).isDirectory() ? copyDirSync(s, d) : writeFileSync(d, readFileSync(s));
    }
}
//# sourceMappingURL=loadSkillsDir.js.map