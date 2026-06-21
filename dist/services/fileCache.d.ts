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
/**
 * Get a cached file entry. Returns null if:
 *  - No cached entry exists
 *  - TTL has expired
 *  - Provided mtimeMs differs from cached mtime (file modified externally)
 */
export declare function getFileCache(filePath: string, mtimeMs?: number): string | null;
/**
 * Store a file's text content in the cache.
 * Automatically evicts the oldest entry if at capacity.
 */
export declare function setFileCache(filePath: string, content: string, mtimeMs: number): void;
/**
 * Invalidate the cache entry for a specific file.
 * Called by WriteTool and EditTool after successfully modifying a file.
 */
export declare function invalidateFileCache(filePath: string): void;
/**
 * Clear all cached file entries (e.g. on session end).
 */
export declare function clearFileCache(): void;
/**
 * Get the number of entries currently in the cache (for diagnostics).
 */
export declare function getFileCacheSize(): number;
//# sourceMappingURL=fileCache.d.ts.map