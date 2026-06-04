/**
 * cleanup.ts — Temporary file cleanup service for Cray Code.
 *
 * Cleans up unnecessary files generated during task execution:
 * - Pasted images in ~/.cray/pasted/ (temp clipboard images)
 * - Old session JSONL files (optional, configurable retention)
 * - Temp files from sub-agent execution
 *
 * Called automatically after each task completes.
 */
import { existsSync, readdirSync, unlinkSync, statSync, rmSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
const DEFAULT_OPTIONS = {
    cleanPastedImages: true,
    sessionRetentionDays: 0,
    pastedImageMaxAgeMs: 60 * 60 * 1000, // 1 hour
};
/** Run cleanup of temporary files after task execution */
export function runCleanup(options = {}) {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    const result = { deletedCount: 0, freedBytes: 0, details: [] };
    // 1. Clean pasted images
    if (opts.cleanPastedImages) {
        const pastedDir = join(homedir(), '.cray', 'pasted');
        if (existsSync(pastedDir)) {
            try {
                const files = readdirSync(pastedDir);
                const now = Date.now();
                for (const file of files) {
                    const fp = join(pastedDir, file);
                    try {
                        const st = statSync(fp);
                        if (st.isFile() && (now - st.mtimeMs) > (opts.pastedImageMaxAgeMs ?? 3_600_000)) {
                            const size = st.size;
                            unlinkSync(fp);
                            result.deletedCount++;
                            result.freedBytes += size;
                            result.details.push(`Removed pasted image: ${file} (${(size / 1024).toFixed(1)}KB)`);
                        }
                    }
                    catch { /* skip */ }
                }
            }
            catch { /* skip */ }
        }
    }
    // 2. Clean old session files (if retention configured)
    if (opts.sessionRetentionDays && opts.sessionRetentionDays > 0) {
        const projectsDir = join(homedir(), '.cray', 'projects');
        if (existsSync(projectsDir)) {
            try {
                const projectDirs = readdirSync(projectsDir);
                const cutoff = Date.now() - opts.sessionRetentionDays * 24 * 60 * 60 * 1000;
                for (const pDir of projectDirs) {
                    const fullPath = join(projectsDir, pDir);
                    try {
                        if (!statSync(fullPath).isDirectory())
                            continue;
                        const files = readdirSync(fullPath);
                        for (const file of files) {
                            if (!file.endsWith('.jsonl'))
                                continue;
                            const fp = join(fullPath, file);
                            try {
                                const st = statSync(fp);
                                if (st.mtimeMs < cutoff) {
                                    const size = st.size;
                                    unlinkSync(fp);
                                    result.deletedCount++;
                                    result.freedBytes += size;
                                    result.details.push(`Removed old session: ${pDir}/${file} (${(size / 1024).toFixed(1)}KB)`);
                                }
                            }
                            catch { /* skip */ }
                        }
                        // Remove empty project directories
                        try {
                            if (readdirSync(fullPath).length === 0) {
                                rmSync(fullPath, { recursive: true, force: true });
                            }
                        }
                        catch { /* skip */ }
                    }
                    catch { /* skip */ }
                }
            }
            catch { /* skip */ }
        }
    }
    return result;
}
/** Clean up the pasted/ directory entirely (call on shutdown) */
export function cleanAllPastedImages() {
    const result = { deletedCount: 0, freedBytes: 0, details: [] };
    const pastedDir = join(homedir(), '.cray', 'pasted');
    if (!existsSync(pastedDir))
        return result;
    try {
        const files = readdirSync(pastedDir);
        for (const file of files) {
            const fp = join(pastedDir, file);
            try {
                const st = statSync(fp);
                if (st.isFile()) {
                    unlinkSync(fp);
                    result.deletedCount++;
                    result.freedBytes += st.size;
                }
            }
            catch { /* skip */ }
        }
        // Remove empty directory
        try {
            rmSync(pastedDir, { recursive: true, force: true });
        }
        catch { /* skip */ }
    }
    catch { /* skip */ }
    return result;
}
//# sourceMappingURL=cleanup.js.map