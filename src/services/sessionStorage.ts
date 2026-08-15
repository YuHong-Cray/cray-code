/**
 * sessionStorage.ts — Session persistence for Cray Code.
 *
 * Mirrors Claude Code's pattern: conversations persist as JSONL files
 * in ~/.cray/projects/<sanitized-project-path>/<sessionId>.jsonl.
 *
 * Each line is a JSON object representing one message entry.
 * Messages are chained via parentUuid for conversation reconstruction.
 */

import {
  mkdir, readdir, readFile, stat, writeFile,
  appendFile, unlink,
} from 'fs/promises';
import { appendFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
import type { Message } from '../types/message.js';

// ─── Paths ────────────────────────────────────────────────────────────

function getProjectsDir(): string {
  return join(homedir(), '.cray', 'projects');
}

export function sanitizePath(projectPath: string): string {
  return projectPath
    .replace(/^[A-Za-z]:/, '')     // Strip Windows drive letter
    .replace(/\\/g, '/')          // Normalize separators
    .replace(/[^a-zA-Z0-9/_-]/g, '_')  // Replace unsafe chars
    .replace(/\/+/g, '/')         // Collapse slashes
    .replace(/\/$/, '')           // Strip trailing slash
    || '_root';
}

export function getProjectDir(cwd: string): string {
  return join(getProjectsDir(), sanitizePath(cwd));
}

export function getSessionPath(cwd: string, sessionId: string): string {
  return join(getProjectDir(cwd), `${sessionId}.jsonl`);
}

// ─── Session Metadata ─────────────────────────────────────────────────

export interface SessionMeta {
  sessionId: string;
  cwd: string;
  firstPrompt: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SessionListEntry {
  sessionId: string;
  firstPrompt: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

// ─── Session List ─────────────────────────────────────────────────────

/**
 * List all saved sessions for the current project directory.
 * Reads the JSONL tail to extract first-prompt metadata.
 */
export async function listSessions(cwd: string): Promise<SessionListEntry[]> {
  const projectDir = getProjectDir(cwd);
  const entries: SessionListEntry[] = [];

  try {
    const files = await readdir(projectDir);
    for (const file of files) {
      if (!file.endsWith('.jsonl')) continue;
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
          } catch { /* skip malformed */ }
        }
      } catch { /* skip */ }

      entries.push({
        sessionId,
        firstPrompt: firstPrompt || '(Empty session)',
        messageCount,
        createdAt,
        updatedAt,
      });
    }
  } catch { /* project dir may not exist */ }

  // Newest first
  return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * List sessions across ALL projects (global resume).
 */
export async function listAllSessions(): Promise<(SessionListEntry & { cwd: string })[]> {
  const projectsDir = getProjectsDir();
  const results: (SessionListEntry & { cwd: string })[] = [];

  try {
    const projectDirs = await readdir(projectsDir);
    for (const pDir of projectDirs) {
      const fullPath = join(projectsDir, pDir);
      try {
        const st = await stat(fullPath);
        if (!st.isDirectory()) continue;

        const files = await readdir(fullPath);
        for (const file of files) {
          if (!file.endsWith('.jsonl')) continue;
          const sessionId = file.replace('.jsonl', '');
          const filePath = join(fullPath, file);
          const fst = await stat(filePath);

          // Read the header line (real cwd) and first user prompt.
          let firstPrompt = '';
          let cwd = '';
          try {
            const content = await readFile(filePath, 'utf-8');
            const lines = content.trim().split('\n');
            if (lines.length > 0) {
              try {
                const header = JSON.parse(lines[0]!);
                if (header.type === 'session' && typeof header.cwd === 'string') {
                  cwd = header.cwd;
                }
              } catch { /* no/legacy header */ }
            }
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
              } catch { /* skip */ }
            }
          } catch { /* skip */ }

          results.push({
            sessionId,
            cwd, // Real cwd from the header line; empty for legacy transcripts.
            firstPrompt: firstPrompt || '(Empty)',
            messageCount: 0,
            createdAt: fst.birthtime.toISOString(),
            updatedAt: fst.mtime.toISOString(),
          });
        }
      } catch { /* skip */ }
    }
  } catch { /* projects dir may not exist */ }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// ─── Session Read/Write ───────────────────────────────────────────────

/**
 * Save a batch of messages to the session transcript file.
 * Calls within the same turn are batched with a short flush delay.
 */
interface WriteEntry {
  cwd: string;
  sessionId: string;
  line: string;
}
let writeQueue: WriteEntry[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let drainPromise: Promise<void> | null = null;
const FLUSH_INTERVAL_MS = 100;

async function drainWriteQueue(): Promise<void> {
  const batch = writeQueue;
  writeQueue = [];

  // Group by session file path, retaining the real cwd for the header line.
  const byFile = new Map<string, { cwd: string; sessionId: string; lines: string[] }>();
  for (const { cwd, sessionId, line } of batch) {
    const path = getSessionPath(cwd, sessionId);
    const entry = byFile.get(path) ?? { cwd, sessionId, lines: [] };
    entry.lines.push(line);
    byFile.set(path, entry);
  }

  for (const [path, entry] of byFile) {
    try {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      // First write to a new session file records a header line with the real
      // cwd, so `listAllSessions` never has to reverse the lossy dir name.
      const header = existsSync(path)
        ? ''
        : `${JSON.stringify({ type: 'session', cwd: entry.cwd, sessionId: entry.sessionId })}\n`;
      await appendFile(path, header + entry.lines.join('\n') + '\n', { mode: 0o600 });
    } catch { /* best-effort, e.g. filesystem full */ }
  }
}

/** Start a single-flight drain; a concurrent drain is never started. */
function runDrain(): void {
  if (drainPromise) return;
  drainPromise = (async () => {
    // Loop so entries that arrive while appending are picked up in the same
    // serialized drain, keeping per-file append order (parentUuid chain) intact.
    while (writeQueue.length > 0) {
      await drainWriteQueue();
    }
  })();
  void drainPromise.finally(() => { drainPromise = null; });
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    runDrain();
  }, FLUSH_INTERVAL_MS);
}

export function recordTranscriptEntry(
  cwd: string,
  sessionId: string,
  entry: Record<string, unknown>,
): void {
  writeQueue.push({ cwd, sessionId, line: JSON.stringify(entry) });
  scheduleFlush();
}

export function recordMessages(
  cwd: string,
  sessionId: string,
  messages: Message[],
  parentUuid?: string | null,
): void {
  let lastUuid = parentUuid ?? null;

  for (const msg of messages) {
    const entry: Record<string, unknown> = {
      type: msg.role,
      uuid: msg.id,
      parentUuid: lastUuid,
      sessionId,
      timestamp: new Date().toISOString(),
      content: (msg as any).content,
    };
    if ((msg as any).model) entry.model = (msg as any).model;
    if ((msg as any).stopReason) entry.stopReason = (msg as any).stopReason;
    if ((msg as any).usage) entry.usage = (msg as any).usage;

    recordTranscriptEntry(cwd, sessionId, entry);

    if (msg.role === 'assistant' || msg.role === 'user') {
      lastUuid = msg.id;
    }
  }
}

/**
 * Flush any pending writes immediately (call before process exit).
 */
export async function flushSessionStorage(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  // Wait for any in-flight drain, then flush whatever remains.
  if (drainPromise) await drainPromise;
  while (writeQueue.length > 0) {
    await drainWriteQueue();
  }
}

/**
 * Synchronously flush pending writes (for process.exit paths).
 */
export function flushSessionStorageSync(): void {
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
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(p, line + '\n', { mode: 0o600 });
    } catch { /* best-effort */ }
  }
}

// ─── Session Load (for /resume) ──────────────────────────────────────

export async function loadSession(
  cwd: string,
  sessionId: string,
): Promise<Message[]> {
  const path = getSessionPath(cwd, sessionId);
  return loadSessionFromFile(path);
}

export async function loadSessionFromFile(filePath: string): Promise<Message[]> {
  const messages: Message[] = [];
  try {
    const content = await readFile(filePath, 'utf-8');
    const lines = content.trim().split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line);
        // Restore: normalize disk format (type field) → memory format (role field)
        const { parentUuid, sessionId: sid, timestamp: ts, type, ...rest } = entry;
        if (type && (entry.id || entry.uuid)) {
          const msg: any = {
            ...rest,
            role: type,   // disk uses 'type', memory uses 'role'
            id: entry.id ?? entry.uuid,
            timestamp: ts ? new Date(ts).getTime() : Date.now(),
          };
          if (msg.stopReason === undefined) msg.stopReason = 'end_turn';
          messages.push(msg as Message);
        }
      } catch { /* skip malformed */ }
    }
  } catch { /* file may not exist */ }
  return messages;
}

// ─── Session Delete ───────────────────────────────────────────────────

export async function deleteSession(cwd: string, sessionId: string): Promise<boolean> {
  const path = getSessionPath(cwd, sessionId);
  try {
    await unlink(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Delete the last-session.json pointer so Next restart does NOT auto-resume
 * the cleared session.
 */
export async function deleteLastSession(): Promise<void> {
  try {
    await unlink(LAST_SESSION_FILE);
  } catch {
    // File may not exist — that's fine.
  }
}

/**
 * Generate a new unique session ID.
 */
export function generateSessionId(): string {
  return `cray-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ─── Get current session ID ───────────────────────────────────────────

let currentSessionId: string | null = null;

export function getCurrentSessionId(): string | null {
  return currentSessionId;
}

export function setCurrentSessionId(id: string): void {
  currentSessionId = id;
}

// ─── Last Session Pointer (for -c / --continue) ──────────────────────

const LAST_SESSION_FILE = join(homedir(), '.cray', 'last-session.json');

export interface LastSessionInfo {
  sessionId: string;
  cwd: string;
  updatedAt: string;
}

/** Save the last session info so --continue can find it */
export async function saveLastSession(info: LastSessionInfo): Promise<void> {
  try {
    await mkdir(dirname(LAST_SESSION_FILE), { recursive: true });
    await writeFile(LAST_SESSION_FILE, JSON.stringify(info, null, 2), 'utf-8');
  } catch { /* best-effort */ }
}

/** Synchronous version for process.exit paths */
export function saveLastSessionSync(info: LastSessionInfo): void {
  try {
    const dir = dirname(LAST_SESSION_FILE);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(LAST_SESSION_FILE, JSON.stringify(info, null, 2), { encoding: 'utf-8', mode: 0o600 });
  } catch { /* best-effort */ }
}

/** Load the last session info */
export async function loadLastSession(): Promise<LastSessionInfo | null> {
  try {
    const content = await readFile(LAST_SESSION_FILE, 'utf-8');
    return JSON.parse(content) as LastSessionInfo;
  } catch {
    return null;
  }
}

/** Resolve the last session for a given cwd. Returns sessionId if it matches cwd. */
export async function getLastSessionForCwd(cwd: string): Promise<string | null> {
  const last = await loadLastSession();
  if (!last) return null;
  // Normalize paths for comparison
  const normalCwd = resolvePath(cwd);
  const normalLast = resolvePath(last.cwd);
  if (normalCwd === normalLast) {
    return last.sessionId;
  }
  return null;
}

function resolvePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
}
