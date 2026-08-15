/**
 * ripgrep.ts — Ripgrep wrapper for Cray Code search tools.
 *
 * Auto-detects whether `rg` is available on the system.
 * If not, fallback functions use the old glob/readline approach.
 * Claude Code pattern: utils/ripgrep.ts
 */

import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { existsSync, createReadStream } from 'fs';
import { createInterface } from 'readline';
import * as path from 'path';
import { glob as globPkg } from 'glob';

// ─── Availability Check ──────────────────────────────────────────────

let _hasRg: boolean | null = null;

export function hasRipgrep(): boolean {
  if (_hasRg !== null) return _hasRg;
  try {
    const result = spawnSync('rg', ['--version'], { stdio: 'pipe', timeout: 3000, encoding: 'utf-8' });
    _hasRg = result.status === 0 && (result.stdout ?? '').includes('ripgrep');
  } catch {
    _hasRg = false;
  }
  return _hasRg;
}

// ─── Glob (via ripgrep) ─────────────────────────────────────────────

export interface GlobOptions {
  pattern: string;
  cwd: string;
  maxResults?: number;
  signal?: AbortSignal;
}

export interface GlobResult {
  files: string[];
  truncated: boolean;
}

/** Glob using `rg --files --glob <pattern>`. Falls back to glob npm package. */
export async function globFiles(opts: GlobOptions): Promise<GlobResult> {
  if (hasRipgrep()) {
    return globFilesRg(opts);
  }
  return globFilesFallback(opts);
}

async function globFilesRg(opts: GlobOptions): Promise<GlobResult> {
  const maxResults = opts.maxResults ?? 100;
  const args = ['--no-config', '--files', `--glob=${opts.pattern}`, '--sort', 'modified', '--hidden', '--no-ignore'];
  // Extract base directory if pattern has a leading dir component
  const base = extractGlobBase(opts.pattern, opts.cwd);

  const { stdout, exitCode } = await spawnRg(args, base, opts.signal);
  if (exitCode !== 0 && exitCode !== 1) {
    // rg returns 1 when no matches, treat as empty
    if (exitCode === 2) throw new Error(`rg error: ${stdout}`);
    return { files: [], truncated: false };
  }

  const lines = stdout.split('\n').filter(Boolean);
  const files = lines.slice(0, maxResults);
  return { files, truncated: lines.length > maxResults };
}

async function globFilesFallback(opts: GlobOptions): Promise<GlobResult> {
  const maxResults = opts.maxResults ?? 100;
  const files = await globPkg(opts.pattern, {
    cwd: opts.cwd,
    absolute: true,
    nodir: true,
    ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/.next/**'],
    posix: true,
  });
  files.sort();
  return { files: files.slice(0, maxResults), truncated: files.length > maxResults };
}

// ─── Content Search (via ripgrep) ───────────────────────────────────

export interface GrepOptions {
  pattern: string;
  cwd: string;
  glob?: string;
  type?: string;
  outputMode?: 'content' | 'files_with_matches' | 'count';
  context?: number;
  beforeContext?: number;
  afterContext?: number;
  caseInsensitive?: boolean;
  multiline?: boolean;
  headLimit?: number;
  offset?: number;
  maxColumns?: number;
  signal?: AbortSignal;
}

export interface GrepMatch {
  file: string;
  line: number;
  content: string;
}

export interface GrepResult {
  mode: string;
  files: string[];
  matches: GrepMatch[];
  content: string;
  numMatches: number;
  appliedLimit?: number;
  appliedOffset?: number;
}

/** Search using ripgrep. Falls back to custom readline search. */
export async function grepSearch(opts: GrepOptions): Promise<GrepResult> {
  if (hasRipgrep()) {
    return grepSearchRg(opts);
  }
  return grepSearchFallback(opts);
}

async function grepSearchRg(opts: GrepOptions): Promise<GrepResult> {
  // `--no-config` prevents a hostile RIPGREP_CONFIG_PATH from injecting flags
  // (e.g. `--pre`) that would execute an arbitrary preprocessor.
  const args: string[] = ['--no-config'];

  // Output mode
  if (opts.outputMode === 'files_with_matches') {
    args.push('-l');
  } else if (opts.outputMode === 'count') {
    args.push('-c');
  } else {
    args.push('-n');
  }

  // Search options
  if (opts.caseInsensitive) args.push('-i');
  if (opts.multiline) args.push('-U', '--multiline-dotall');
  if (opts.context != null) args.push('-C', String(opts.context));
  if (opts.beforeContext != null) args.push('-B', String(opts.beforeContext));
  if (opts.afterContext != null) args.push('-A', String(opts.afterContext));
  if (opts.maxColumns != null) args.push('--max-columns', String(opts.maxColumns));

  // Glob filter
  if (opts.glob) {
    // Handle brace patterns (preserve as-is) and comma-separated globs
    const globs = opts.glob.includes('{') ? [opts.glob] : opts.glob.split(/[,\s]+/).filter(Boolean);
    for (const g of globs) {
      args.push(`--glob=${g.trim()}`);
    }
  }

  // File type filter
  if (opts.type) {
    args.push(`--type=${opts.type}`);
  }

  // Head limit (rg doesn't have it directly — limit lines post-hoc)
  const headLimit = opts.headLimit ?? 250;
  const offset = opts.offset ?? 0;

  // Exclude VCS dirs
  args.push('--no-ignore-vcs');

  // Max columns caps to avoid bloat
  args.push('--max-columns', '500');

  // Pattern with dash prefix safety
  const pattern = opts.pattern.startsWith('-') ? `-e ${opts.pattern}` : opts.pattern;
  args.push(pattern, '.');

  const { stdout, exitCode } = await spawnRg(args, opts.cwd, opts.signal);
  if (exitCode !== 0 && exitCode !== 1) {
    if (exitCode === 2) {
      return { mode: opts.outputMode ?? 'content', files: [], matches: [], content: '', numMatches: 0 };
    }
    throw new Error(`rg error (exit ${exitCode})`);
  }

  const lines = stdout.split('\n').filter((l) => l.trim());

  // Apply offset + head limit
  const limited = lines.slice(offset, offset + headLimit);
  const appliedLimit = lines.length > offset + headLimit ? headLimit : undefined;
  const appliedOffset = offset > 0 ? offset : undefined;

  // Parse output based on mode
  if (opts.outputMode === 'files_with_matches') {
    const files = limited
      .map((l) => path.relative(opts.cwd, l.trim()).replace(/\\/g, '/'))
      .filter(Boolean);
    return {
      mode: 'files_with_matches',
      files,
      matches: [],
      content: limited.join('\n'),
      numMatches: files.length,
      appliedLimit,
      appliedOffset,
    };
  }

  if (opts.outputMode === 'count') {
    return {
      mode: 'count',
      files: [],
      matches: [],
      content: limited.join('\n'),
      numMatches: limited.length,
      appliedLimit,
      appliedOffset,
    };
  }

  // Content mode: parse "file:line:content"
  const matches: GrepMatch[] = [];
  const filesSet = new Set<string>();
  let currentFile = '';

  for (const line of limited) {
    const sepIdx = line.indexOf(':');
    if (sepIdx === -1) continue;

    // rg format: path:line:content
    // But path may start with ./ or be relative
    let rest = line;
    let file: string;
    let lineNumStr: string;
    let content: string;

    if (line[0] === '{' || line[0] === '[' || line[0] === '"') {
      // JSON lines mode or unusual output — skip parsing
      continue;
    }

    const firstColon = line.indexOf(':');
    const secondColon = line.indexOf(':', firstColon + 1);

    if (secondColon === -1) {
      // -- separator line or context line
      continue;
    }

    file = line.slice(0, firstColon);
    lineNumStr = line.slice(firstColon + 1, secondColon);
    content = line.slice(secondColon + 1);

    const lineNum = parseInt(lineNumStr, 10);
    if (isNaN(lineNum)) continue;

    currentFile = file;
    filesSet.add(file);
    matches.push({ file, line: lineNum, content: content.slice(0, 500) });
  }

  return {
    mode: 'content',
    files: Array.from(filesSet),
    matches,
    content: limited.join('\n'),
    numMatches: matches.length,
    appliedLimit,
    appliedOffset,
  };
}

// ─── Fallback: readline-based grep (no rg) ──────────────────────────

async function grepSearchFallback(opts: GrepOptions): Promise<GrepResult> {
  const searchDir = opts.cwd;
  const regex = new RegExp(opts.pattern, opts.caseInsensitive ? 'gi' : 'g');
  const fileGlob = opts.glob ?? '**/*';
  const files = await globPkg(fileGlob, {
    cwd: searchDir,
    absolute: true,
    nodir: true,
    ignore: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/.next/**'],
  });

  const targetFiles = files.slice(0, 500);
  const allMatches: Array<{ file: string; line: number; content: string }> = [];
  const maxResults = opts.headLimit ?? 250;
  let total = 0;

  for (const file of targetFiles) {
    if (total >= maxResults) break;
    try {
      const rl = createInterface({
        input: createReadStream(file, { encoding: 'utf-8', highWaterMark: 65536 }),
        crlfDelay: Infinity,
      });
      let lineNo = 0;
      for await (const line of rl) {
        lineNo++;
        if (total >= maxResults) break;
        const m = line.match(regex);
        if (m) {
          const relPath = path.relative(searchDir, file).replace(/\\/g, '/');
          allMatches.push({ file: relPath, line: lineNo, content: line.trim().slice(0, 500) });
          total++;
          if (opts.outputMode === 'files_with_matches') break;
        }
      }
      rl.close();
    } catch { /* skip unreadable files */ }
  }

  const filesSet = new Set(allMatches.map((m) => m.file));

  if (opts.outputMode === 'files_with_matches') {
    const fnames = Array.from(filesSet);
    return { mode: 'files_with_matches', files: fnames, matches: [], content: fnames.join('\n'), numMatches: fnames.length };
  }
  if (opts.outputMode === 'count') {
    return { mode: 'count', files: Array.from(filesSet), matches: [], content: `Found ${total} matches in ${filesSet.size} files`, numMatches: total };
  }

  return { mode: 'content', files: Array.from(filesSet), matches: allMatches, content: allMatches.map((m) => `${m.file}:${m.line}:${m.content}`).join('\n'), numMatches: total };
}

// ─── Ripgrep Spawn ─────────────────────────────────────────────────

function spawnRg(args: string[], cwd: string, signal?: AbortSignal): Promise<{ stdout: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn('rg', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 30_000,
    });

    if (signal) {
      signal.addEventListener('abort', () => { child.kill(); }, { once: true });
    }

    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf-8'); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf-8'); });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        // rg not found — invalidate cache and fall through
        _hasRg = false;
        resolve({ stdout: '', exitCode: 2 });
      } else {
        reject(err);
      }
    });

    child.on('close', (code) => {
      resolve({ stdout, exitCode: code ?? 1 });
    });
  });
}

// ─── Helpers ────────────────────────────────────────────────────────

function extractGlobBase(pattern: string, cwd: string): string {
  // If pattern starts with a path component (e.g. "src/**/*.ts"),
  // extract the base dir for ripgrep's PATH argument.
  const firstStar = pattern.indexOf('*');
  if (firstStar === -1) return cwd;
  const base = pattern.slice(0, pattern.lastIndexOf('/', firstStar));
  if (!base) return cwd;
  const resolved = path.resolve(cwd, base);
  return existsSync(resolved) ? resolved : cwd;
}
