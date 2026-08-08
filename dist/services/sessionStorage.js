/**
 * sessionStorage.ts — Session persistence for Cray Code.
 *
 * Mirrors Claude Code's pattern: conversations persist as JSONL files
 * in ~/.cray/projects/<sanitized-project-path>/<sessionId>.jsonl.
 *
 * Each line is a JSON object representing one message entry.
 * Messages are chained via parentUuid for conversation reconstruction.
 */
import { mkdir, readdir, readFile, stat, writeFile, appendFile, unlink, } from 'fs/promises';
import { appendFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
// ─── Paths ────────────────────────────────────────────────────────────
function getProjectsDir() {
    return join(homedir(), '.cray', 'projects');
}
export function sanitizePath(projectPath) {
    return projectPath
        .replace(/^[A-Za-z]:/, '') // Strip Windows drive letter
        .replace(/\\/g, '/') // Normalize separators
        .replace(/[^a-zA-Z0-9/_-]/g, '_') // Replace unsafe chars
        .replace(/\/+/g, '/') // Collapse slashes
        .replace(/\/$/, '') // Strip trailing slash
        || '_root';
}
export function getProjectDir(cwd) {
    return join(getProjectsDir(), sanitizePath(cwd));
}
export function getSessionPath(cwd, sessionId) {
    return join(getProjectDir(cwd), `${sessionId}.jsonl`);
}
// ─── Session List ─────────────────────────────────────────────────────
/**
 * List all saved sessions for the current project directory.
 * Reads the JSONL tail to extract first-prompt metadata.
 */
export async function listSessions(cwd) {
    const projectDir = getProjectDir(cwd);
    const entries = [];
    try {
        const files = await readdir(projectDir);
        for (const file of files) {
            if (!file.endsWith('.jsonl'))
                continue;
            const sessionId = file.replace('.jsonl', '');
            const filePath = join(projectDir, file);
            let firstPrompt = '';
            let messageCount = 0;
            let createdAt = '';
            let updatedAt = '';
            try {
                const st = await stat(filePath);
                createdAt = st.birthtime.toISOString();
                updatedAt = st.mtime.toISOString();
                // Read first and last few entries to extract metadata
                const content = await readFile(filePath, 'utf-8');
                const lines = content.trim().split('\n');
                messageCount = lines.length;
                // Find first user message for display
                for (const line of lines) {
                    try {
                        const entry = JSON.parse(line);
                        if (entry.type === 'user' && !entry.isMeta) {
                            const msg = typeof entry.content === 'string'
                                ? entry.content
                                : entry.content?.[0]?.text ?? '';
                            firstPrompt = msg.replace(/\n/g, ' ').trim().slice(0, 120);
                            break;
                        }
                    }
                    catch { /* skip malformed */ }
                }
            }
            catch { /* skip */ }
            entries.push({
                sessionId,
                firstPrompt: firstPrompt || '(Empty session)',
                messageCount,
                createdAt,
                updatedAt,
            });
        }
    }
    catch { /* project dir may not exist */ }
    // Newest first
    return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
/**
 * List sessions across ALL projects (global resume).
 */
export async function listAllSessions() {
    const projectsDir = getProjectsDir();
    const results = [];
    try {
        const projectDirs = await readdir(projectsDir);
        for (const pDir of projectDirs) {
            const fullPath = join(projectsDir, pDir);
            try {
                const st = await stat(fullPath);
                if (!st.isDirectory())
                    continue;
                const files = await readdir(fullPath);
                for (const file of files) {
                    if (!file.endsWith('.jsonl'))
                        continue;
                    const sessionId = file.replace('.jsonl', '');
                    const filePath = join(fullPath, file);
                    const fst = await stat(filePath);
                    // Quick first-prompt read
                    let firstPrompt = '';
                    try {
                        const content = await readFile(filePath, 'utf-8');
                        const lines = content.trim().split('\n');
                        for (const line of lines) {
                            try {
                                const entry = JSON.parse(line);
                                if (entry.type === 'user' && !entry.isMeta) {
                                    const msg = typeof entry.content === 'string'
                                        ? entry.content
                                        : entry.content?.[0]?.text ?? '';
                                    firstPrompt = msg.replace(/\n/g, ' ').trim().slice(0, 120);
                                    break;
                                }
                            }
                            catch { /* skip */ }
                        }
                    }
                    catch { /* skip */ }
                    results.push({
                        sessionId,
                        cwd: pDir.replace(/_/g, '/'), // Approximate reverse of sanitizePath
                        firstPrompt: firstPrompt || '(Empty)',
                        messageCount: 0,
                        createdAt: fst.birthtime.toISOString(),
                        updatedAt: fst.mtime.toISOString(),
                    });
                }
            }
            catch { /* skip */ }
        }
    }
    catch { /* projects dir may not exist */ }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
let writeQueue = [];
let flushTimer = null;
const FLUSH_INTERVAL_MS = 100;
async function drainWriteQueue() {
    const batch = writeQueue;
    writeQueue = [];
    // Group by session file path
    const byFile = new Map();
    for (const { cwd, sessionId, line } of batch) {
        const path = getSessionPath(cwd, sessionId);
        const lines = byFile.get(path) || [];
        lines.push(line);
        byFile.set(path, lines);
    }
    for (const [path, lines] of byFile) {
        try {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 });
            await appendFile(path, lines.join('\n') + '\n', { mode: 0o600 });
        }
        catch { /* best-effort, e.g. filesystem full */ }
    }
}
function scheduleFlush() {
    if (flushTimer)
        return;
    flushTimer = setTimeout(async () => {
        flushTimer = null;
        await drainWriteQueue();
    }, FLUSH_INTERVAL_MS);
}
export function recordTranscriptEntry(cwd, sessionId, entry) {
    writeQueue.push({ cwd, sessionId, line: JSON.stringify(entry) });
    scheduleFlush();
}
export function recordMessages(cwd, sessionId, messages, parentUuid) {
    let lastUuid = parentUuid ?? null;
    for (const msg of messages) {
        const entry = {
            type: msg.role,
            uuid: msg.id,
            parentUuid: lastUuid,
            sessionId,
            timestamp: new Date().toISOString(),
            content: msg.content,
        };
        if (msg.model)
            entry.model = msg.model;
        if (msg.stopReason)
            entry.stopReason = msg.stopReason;
        if (msg.usage)
            entry.usage = msg.usage;
        recordTranscriptEntry(cwd, sessionId, entry);
        if (msg.role === 'assistant' || msg.role === 'user') {
            lastUuid = msg.id;
        }
    }
}
/**
 * Flush any pending writes immediately (call before process exit).
 */
export async function flushSessionStorage() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    await drainWriteQueue();
}
/**
 * Synchronously flush pending writes (for process.exit paths).
 */
export function flushSessionStorageSync() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    const batch = writeQueue;
    writeQueue = [];
    for (const { cwd, sessionId, line } of batch) {
        try {
            const p = getSessionPath(cwd, sessionId);
            const dir = dirname(p);
            if (!existsSync(dir))
                mkdirSync(dir, { recursive: true, mode: 0o700 });
            appendFileSync(p, line + '\n', { mode: 0o600 });
        }
        catch { /* best-effort */ }
    }
}
// ─── Session Load (for /resume) ──────────────────────────────────────
export async function loadSession(cwd, sessionId) {
    const path = getSessionPath(cwd, sessionId);
    return loadSessionFromFile(path);
}
export async function loadSessionFromFile(filePath) {
    const messages = [];
    try {
        const content = await readFile(filePath, 'utf-8');
        const lines = content.trim().split('\n');
        for (const line of lines) {
            if (!line.trim())
                continue;
            try {
                const entry = JSON.parse(line);
                // Restore: normalize disk format (type field) → memory format (role field)
                const { parentUuid, sessionId: sid, timestamp: ts, type, ...rest } = entry;
                if (type && (entry.id || entry.uuid)) {
                    const msg = {
                        ...rest,
                        role: type, // disk uses 'type', memory uses 'role'
                        id: entry.id ?? entry.uuid,
                        timestamp: ts ? new Date(ts).getTime() : Date.now(),
                    };
                    if (msg.stopReason === undefined)
                        msg.stopReason = 'end_turn';
                    messages.push(msg);
                }
            }
            catch { /* skip malformed */ }
        }
    }
    catch { /* file may not exist */ }
    return messages;
}
// ─── Session Delete ───────────────────────────────────────────────────
export async function deleteSession(cwd, sessionId) {
    const path = getSessionPath(cwd, sessionId);
    try {
        await unlink(path);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Delete the last-session.json pointer so Next restart does NOT auto-resume
 * the cleared session.
 */
export async function deleteLastSession() {
    try {
        await unlink(LAST_SESSION_FILE);
    }
    catch {
        // File may not exist — that's fine.
    }
}
/**
 * Generate a new unique session ID.
 */
export function generateSessionId() {
    return `cray-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
// ─── Get current session ID ───────────────────────────────────────────
let currentSessionId = null;
export function getCurrentSessionId() {
    return currentSessionId;
}
export function setCurrentSessionId(id) {
    currentSessionId = id;
}
// ─── Last Session Pointer (for -c / --continue) ──────────────────────
const LAST_SESSION_FILE = join(homedir(), '.cray', 'last-session.json');
/** Save the last session info so --continue can find it */
export async function saveLastSession(info) {
    try {
        await mkdir(dirname(LAST_SESSION_FILE), { recursive: true });
        await writeFile(LAST_SESSION_FILE, JSON.stringify(info, null, 2), 'utf-8');
    }
    catch { /* best-effort */ }
}
/** Synchronous version for process.exit paths */
export function saveLastSessionSync(info) {
    try {
        const dir = dirname(LAST_SESSION_FILE);
        if (!existsSync(dir))
            mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(LAST_SESSION_FILE, JSON.stringify(info, null, 2), { encoding: 'utf-8', mode: 0o600 });
    }
    catch { /* best-effort */ }
}
/** Load the last session info */
export async function loadLastSession() {
    try {
        const content = await readFile(LAST_SESSION_FILE, 'utf-8');
        return JSON.parse(content);
    }
    catch {
        return null;
    }
}
/** Resolve the last session for a given cwd. Returns sessionId if it matches cwd. */
export async function getLastSessionForCwd(cwd) {
    const last = await loadLastSession();
    if (!last)
        return null;
    // Normalize paths for comparison
    const normalCwd = resolvePath(cwd);
    const normalLast = resolvePath(last.cwd);
    if (normalCwd === normalLast) {
        return last.sessionId;
    }
    return null;
}
function resolvePath(p) {
    return p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
}
//# sourceMappingURL=sessionStorage.js.map