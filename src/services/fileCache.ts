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
 *  - Max entries: 20 (LRU-ish: oldest evicted when full)
 *  - Manual invalidation on Write/Edit tool calls
 */

const DEFAULT_TTL_MS = 30_000;
const MAX_ENTRIES = 20;

interface CacheEntry {
  content: string;
  mtimeMs: number;
  cachedAt: number;
}

const cache = new Map<string, CacheEntry>();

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
    cache.delete(filePath);
    return null;
  }

  // mtime mismatch — file was modified outside of our tools
  if (mtimeMs !== undefined && entry.mtimeMs !== mtimeMs) {
    cache.delete(filePath);
    return null;
  }

  return entry.content;
}

/**
 * Store a file's text content in the cache.
 * Automatically evicts the oldest entry if at capacity.
 */
export function setFileCache(
  filePath: string,
  content: string,
  mtimeMs: number,
): void {
  // Evict oldest entry if at capacity
  if (cache.size >= MAX_ENTRIES && !cache.has(filePath)) {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;
    for (const [key, entry] of cache) {
      if (entry.cachedAt < oldestTime) {
        oldestTime = entry.cachedAt;
        oldestKey = key;
      }
    }
    if (oldestKey) cache.delete(oldestKey);
  }

  cache.set(filePath, { content, mtimeMs, cachedAt: Date.now() });
}

/**
 * Invalidate the cache entry for a specific file.
 * Called by WriteTool and EditTool after successfully modifying a file.
 */
export function invalidateFileCache(filePath: string): void {
  cache.delete(filePath);
}

/**
 * Clear all cached file entries (e.g. on session end).
 */
export function clearFileCache(): void {
  cache.clear();
}

/**
 * Get the number of entries currently in the cache (for diagnostics).
 */
export function getFileCacheSize(): number {
  return cache.size;
}
