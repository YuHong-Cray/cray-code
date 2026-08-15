/**
 * atomicWrite.ts — Atomic file writes for Cray Code.
 *
 * Mirrors DeepSeek Harness's writeAtomic pattern (storage-json/src/atomic.ts):
 * write to a private temp file, fsync it, then rename over the target so a
 * crash mid-write can never leave a truncated/corrupted file.
 */

import { writeFileSync, renameSync, mkdirSync, openSync, fsyncSync, closeSync } from 'fs';
import { dirname, join, basename } from 'path';

/**
 * Write `content` to `filePath` atomically. Creates parent directories and
 * enforces owner-only permissions. fsync is best-effort; rename still provides
 * atomicity on every platform.
 */
export function writeFileAtomicSync(
  filePath: string,
  content: string,
  mode: number = 0o600,
): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.${basename(filePath)}.${process.pid}.${Date.now().toString(36)}.tmp`);
  writeFileSync(tmp, content, { encoding: 'utf-8', mode });

  let fd: number | undefined;
  try {
    fd = openSync(tmp, 'r+');
    fsyncSync(fd);
  } catch {
    // fsync can be rejected on some filesystems; atomicity still holds.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }

  renameSync(tmp, filePath);

  // fsync the parent directory so the rename itself is durable. Windows NTFS
  // journals directory metadata, so this is a POSIX-only best-effort step.
  if (process.platform !== 'win32') {
    let dirFd: number | undefined;
    try {
      dirFd = openSync(dir, 'r');
      fsyncSync(dirFd);
    } catch {
      // Some platforms reject opening a directory for fsync.
    } finally {
      if (dirFd !== undefined) closeSync(dirFd);
    }
  }
}
