/**
 * pathBoundary.ts — Workspace path boundary enforcement for Cray Code.
 *
 * Inspired by DeepSeek Harness's filesystem policy (sandbox-windows-acl
 * path-boundary + defensive patterns): file tools must never escape the
 * declared working directory, either lexically via `..`/absolute paths or
 * through a symbolic link into the filesystem outside the workspace.
 */

import { existsSync, realpathSync } from 'fs';
import { dirname, isAbsolute, join, relative, resolve } from 'path';

/** Return whether `candidate` sits inside `root` (or equals it). */
export function isPathWithin(candidate: string, root: string): boolean {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Canonicalize a path for boundary comparison by resolving symlinks on the
 * deepest existing ancestor and re-appending the not-yet-existing tail. This
 * neutralizes a symlink inside the workspace that points outside it.
 */
function canonicalizeForComparison(targetPath: string): string {
  const abs = resolve(targetPath);
  const tail: string[] = [];
  let cursor = abs;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(cursor.slice(parent.length + 1));
    cursor = parent;
  }
  const base = realpathSync(cursor);
  return tail.length > 0 ? join(base, ...tail) : base;
}

/**
 * Assert that a target path stays inside one of the given workspace roots.
 * Returns the lexically-resolved absolute path. Throws an Error when the path
 * escapes the roots, including via a symlink whose target lies outside.
 */
export function assertWithinWorkspace(targetPath: string, roots: string[]): string {
  const abs = resolve(targetPath);

  const withinRoots = roots.some((root) => isPathWithin(abs, root));
  if (!withinRoots) {
    throw new Error(`Path is outside the allowed workspace: ${abs}`);
  }

  // Symlink escape: realpath the deepest existing ancestor and re-check.
  const canonical = canonicalizeForComparison(abs);
  const canonicalWithin = roots.some((root) => isPathWithin(canonical, root));
  if (!canonicalWithin) {
    throw new Error(`Path resolves outside the allowed workspace via symlink: ${abs}`);
  }

  return abs;
}

/**
 * Collect the effective workspace roots for a tool invocation: the explicit
 * `workingDirectories` when present, otherwise the process working directory.
 */
export function workspaceRoots(cwd: string, workingDirectories?: string[]): string[] {
  if (workingDirectories && workingDirectories.length > 0) {
    return workingDirectories.map((d) => resolve(d));
  }
  return [resolve(cwd)];
}
