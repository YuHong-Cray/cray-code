/**
 * Memory System for Cray Code.
 *
 * Mirrors Claude Code's memory/ directory design.
 * Persistent memory stored as markdown files in .cray/memory/:
 *   user/        — user preferences, role, knowledge
 *   project/     — project decisions, constraints, ongoing work
 *   feedback/    — user corrections, confirmed approaches
 *   reference/   — pointers to external resources (docs, dashboards, etc.)
 *
 * Memories are auto-injected into the system prompt on each turn.
 */

import { existsSync, readFileSync, readdirSync, mkdirSync, unlinkSync } from 'fs';
import { join, basename } from 'path';
import { homedir } from 'os';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';

// ─── Types ───────────────────────────────────────────────────────────

export type MemoryType = 'user' | 'project' | 'feedback' | 'reference';

export interface MemoryEntry {
  type: MemoryType;
  name: string;
  description: string;
  content: string;
  path: string;
}

// ─── Directory Resolution ──────────────────────────────────────────

export function getMemoryDirectories(projectRoot?: string): string[] {
  const dirs: string[] = [];

  // Global memory: ~/.cray/memory/
  const globalDir = join(homedir(), '.cray', 'memory');
  if (existsSync(globalDir)) dirs.push(globalDir);

  // Project memory: <project>/.cray/memory/
  if (projectRoot) {
    const projectDir = join(projectRoot, '.cray', 'memory');
    if (existsSync(projectDir)) dirs.push(projectDir);
  }

  return dirs;
}

function getTypeDir(base: string, type: MemoryType): string {
  return join(base, type);
}

/** Sanitize a memory name into a safe filename, shared by save and delete. */
function sanitizeMemoryName(name: string): string {
  return name.replace(/[^a-zA-Z0-9一-鿿_-]/g, '-');
}

// ─── Load All Memories ─────────────────────────────────────────────

export function loadAllMemories(projectRoot?: string): MemoryEntry[] {
  const dirs = getMemoryDirectories(projectRoot);
  const entries: MemoryEntry[] = [];

  for (const dir of dirs) {
    for (const type of ['user', 'project', 'feedback', 'reference'] as MemoryType[]) {
      const typeDir = join(dir, type);
      if (!existsSync(typeDir)) continue;
      try {
        for (const file of readdirSync(typeDir)) {
          if (!file.endsWith('.md')) continue;
          const filePath = join(typeDir, file);
          try {
            const content = readFileSync(filePath, 'utf-8');
            const entry = parseMemoryFile(file, content, filePath, type);
            if (entry) entries.push(entry);
          } catch { /* skip unreadable */ }
        }
      } catch { /* skip unreadable dir */ }
    }
  }

  return entries;
}

/** Build the memory prompt block injected into system prompt */
export function buildMemoryPrompt(projectRoot?: string): string {
  const entries = loadAllMemories(projectRoot);
  if (entries.length === 0) return '';

  // Group by type
  const byType: Record<string, MemoryEntry[]> = {};
  for (const e of entries) {
    (byType[e.type] ??= []).push(e);
  }

  const lines: string[] = [];
  lines.push('─── Persistent Memory ───');
  lines.push('');

  const labels: Record<string, string> = {
    user: 'About You (user profile)',
    project: 'Project Context',
    feedback: 'Feedback & Preferences',
    reference: 'External References',
  };

  for (const [type, mems] of Object.entries(byType)) {
    lines.push(`[${labels[type] || type}]`);
    for (const m of mems.slice(0, 5)) {
      lines.push(`- ${m.description}`);
    }
    lines.push('');
  }

  lines.push(`(${entries.length} total memories loaded)`);
  return lines.join('\n');
}

/** Build a single memory entry' full content for tool display */
export function buildMemoryContentPrompt(projectRoot?: string): string {
  const entries = loadAllMemories(projectRoot);
  if (entries.length === 0) return '';

  const lines: string[] = ['MEMORY CONTEXT:', ''];
  for (const e of entries) {
    lines.push(`--- ${e.type}: ${e.name} ---`);
    lines.push(e.content.slice(0, 500));
    lines.push('');
  }
  return lines.join('\n');
}

// ─── Save / Create ─────────────────────────────────────────────────

export function saveMemory(
  type: MemoryType,
  name: string,
  description: string,
  content: string,
  projectRoot?: string,
): { success: boolean; message: string; path: string } {
  const baseDir = projectRoot
    ? join(projectRoot, '.cray', 'memory')
    : join(homedir(), '.cray', 'memory');

  const typeDir = join(baseDir, type);
  mkdirSync(typeDir, { recursive: true, mode: 0o700 });

  const safeName = sanitizeMemoryName(name);
  const filePath = join(typeDir, `${safeName}.md`);

  const frontmatter = [
    '---',
    `name: ${safeName}`,
    `description: ${description}`,
    `type: ${type}`,
    '---',
    '',
    content,
  ].join('\n');

  writeFileAtomicSync(filePath, frontmatter, 0o600);
  return { success: true, message: `Memory "${name}" saved as ${type}.`, path: filePath };
}

export function deleteMemory(
  type: MemoryType,
  name: string,
  projectRoot?: string,
): { success: boolean; message: string } {
  const dirs = getMemoryDirectories(projectRoot);
  const safeName = sanitizeMemoryName(name);
  for (const dir of dirs) {
    const filePath = join(dir, type, `${safeName}.md`);
    if (existsSync(filePath)) {
      unlinkSync(filePath);
      return { success: true, message: `Memory "${name}" deleted.` };
    }
  }
  return { success: false, message: `Memory "${name}" not found.` };
}

export function listMemories(projectRoot?: string): MemoryEntry[] {
  return loadAllMemories(projectRoot);
}

// ─── Memory Injection Hint for System Prompt ──────────────────────

export function getMemoryInjectionHint(): string {
  return [
    'You have access to a persistent memory system.',
    `Memories are stored in ~/.cray/memory/ and <project>/.cray/memory/.`,
    'Types: user (about the user), project (project context), feedback (preferences), reference (external refs).',
    'When the user says "remember this" or gives feedback about how to work, SAVE IT using the memory tool.',
    'When relevant, recall memories to personalize responses.',
  ].join('\n');
}

// ─── Parser ───────────────────────────────────────────────────────

function parseMemoryFile(
  filename: string,
  content: string,
  filePath: string,
  type: MemoryType,
): MemoryEntry | null {
  let name = basename(filename, '.md');
  let description = '';

  if (content.startsWith('---')) {
    const endIdx = content.indexOf('---', 3);
    if (endIdx > 0) {
      const fm = content.slice(3, endIdx).trim();
      for (const line of fm.split('\n')) {
        const ci = line.indexOf(':');
        if (ci < 0) continue;
        const k = line.slice(0, ci).trim();
        const v = line.slice(ci + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'name') name = v || name;
        if (k === 'description') description = v;
      }
    }
  }

  if (!description) {
    description = content
      .replace(/^---[\s\S]*?---/, '')
      .trim()
      .split('\n')
      .find((l) => l.trim() && !l.startsWith('#'))
      ?.trim()
      .slice(0, 80) || name;
  }

  return { type, name, description, content, path: filePath };
}
