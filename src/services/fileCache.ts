/**
 * fileCache.ts — Simple TTL-based file read cache for Cray Code.
 *
 * Caches file contents to eliminate redundant disk reads within a short time
 * window. The cache is invalidated on file modification (via WriteTool/EditTool)
 * or when the file's mtime changes (external edits).
 *
 * Design:
 *  - Key: normalized absolute file path
 *  - Value: raw text content + file mtime (for staleness detection)
 *  - TTL: 30 seconds (entry is evicted on read after expiry)
 *  - Bounds: max entry count AND max total bytes (LRU-ish eviction)
 *  - Manual invalidation on Write/Edit tool calls
 */

const DEFAULT_TTL_MS = 30_000;
const MAX_ENTRIES = 20;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024; // 8MB total
const MAX_SINGLE_ENTRY_BYTES = 2 * 1024 * 1024; // 2MB per file

interface CacheEntry {
  content: string;
  mtimeMs: number;
  cachedAt: number;
  bytes: number;
}

const cache = new Map<string, CacheEntry>();
let totalBytes = 0;

/**
 * Get a cached file entry. Returns null if:
 *  - No cached entry exists
 *  - TTL has expired
 *  - Provided mtimeMs differs from cached mtime (file modified externally)
 */
export function getFileCache(
  filePath: string,
  mtimeMs?: number,
): string | null {
  const entry = cache.get(filePath);
  if (!entry) return null;

  // TTL expiry
  if (Date.now() - entry.cachedAt > DEFAULT_TTL_MS) {
    removeEntry(filePath, entry);
    return null;
  }

  // mtime mismatch — file was modified outside of our tools
  if (mtimeMs !== undefined && entry.mtimeMs !== mtimeMs) {
    removeEntry(filePath, entry);
    return null;
  }

  return entry.content;
}

/**
 * Store a file's text content in the cache.
 * Skips oversized files and evicts the oldest entries until both the entry
 * count and total byte caps are satisfied.
 */
export function setFileCache(
  filePath: string,
  content: string,
  mtimeMs: number,
): void {
  const bytes = Buffer.byteLength(content, 'utf-8');
  if (bytes > MAX_SINGLE_ENTRY_BYTES) return; // never cache oversized files

  // Re-caching an existing path: remove its old accounting first.
  const existing = cache.get(filePath);
  if (existing) {
    removeEntry(filePath, existing);
  }

  // Evict oldest entries until within the entry and byte caps.
  while (
    cache.size >= MAX_ENTRIES ||
    (cache.size > 0 && totalBytes + bytes > MAX_TOTAL_BYTES)
  ) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, entry] of cache) {
      if (entry.cachedAt < oldestTime) {
        oldestTime = entry.cachedAt;
        oldestKey = key;
      }
    }
    if (oldestKey === null) break;
    const oldest = cache.get(oldestKey)!;
    removeEntry(oldestKey, oldest);
  }

  cache.set(filePath, { content, mtimeMs, cachedAt: Date.now(), bytes });
  totalBytes += bytes;
}

/**
 * Invalidate the cache entry for a specific file.
 * Called by WriteTool and EditTool after successfully modifying a file.
 */
export function invalidateFileCache(filePath: string): void {
  const entry = cache.get(filePath);
  if (entry) removeEntry(filePath, entry);
  else cache.delete(filePath);
}

/**
 * Clear all cached file entries (e.g. on session end).
 */
export function clearFileCache(): void {
  cache.clear();
  totalBytes = 0;
}

/**
 * Get the number of entries currently in the cache (for diagnostics).
 */
export function getFileCacheSize(): number {
  return cache.size;
}

function removeEntry(filePath: string, entry: CacheEntry): void {
  cache.delete(filePath);
  totalBytes -= entry.bytes;
  if (totalBytes < 0) totalBytes = 0;
}
