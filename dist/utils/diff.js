/**
 * diff.ts — Simple line-level diff generator for Cray Code.
 *
 * Implements a basic LCS (Longest Common Subsequence) algorithm to produce
 * unified-diff-style output from two strings. No external dependencies.
 *
 * Used by DiffBlock to display before/after file changes.
 */
// ─── Types ────────────────────────────────────────────────────────
import { execFileSync } from 'child_process';
// ─── LCS-based Diff ───────────────────────────────────────────────
/**
 * Compute the LCS (Longest Common Subsequence) table.
 * Standard dynamic programming approach.
 */
function lcsTable(a, b) {
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = a[i - 1] === b[j - 1]
                ? dp[i - 1][j - 1] + 1
                : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
    }
    return dp;
}
/**
 * Backtrack through LCS table to produce edit operations.
 * Returns an array of operations: 0 = keep, 1 = delete, 2 = insert.
 */
function backtrack(dp, a, b, i, j) {
    const ops = [];
    while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
            ops.push(0); // keep
            i--;
            j--;
        }
        else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
            ops.push(2); // insert
            j--;
        }
        else {
            ops.push(1); // delete
            i--;
        }
    }
    ops.reverse();
    return ops;
}
/**
 * Generate a unified diff between two strings.
 *
 * @param oldStr - The original string ("before")
 * @param newStr - The modified string ("after")
 * @param contextLines - Number of context lines around each hunk (default 3)
 * @returns DiffResult with added/removed counts and hunks
 */
export function generateDiff(oldStr, newStr, contextLines = 3) {
    const oldLines = oldStr === '' ? [] : oldStr.split('\n');
    const newLines = newStr === '' ? [] : newStr.split('\n');
    // ── Edge case: both empty ──
    if (oldLines.length === 0 && newLines.length === 0) {
        return { added: 0, removed: 0, hunks: [] };
    }
    // ── Edge case: no old content (new file) ──
    if (oldLines.length === 0) {
        const hunk = {
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: newLines.length,
            lines: newLines.map((text, idx) => ({
                type: 'add',
                text,
                newLineNo: idx + 1,
            })),
        };
        return { added: newLines.length, removed: 0, hunks: [hunk] };
    }
    // ── Edge case: no new content (file deleted) ──
    if (newLines.length === 0) {
        const hunk = {
            oldStart: 1,
            oldLines: oldLines.length,
            newStart: 0,
            newLines: 0,
            lines: oldLines.map((text, idx) => ({
                type: 'del',
                text,
                oldLineNo: idx + 1,
            })),
        };
        return { added: 0, removed: oldLines.length, hunks: [hunk] };
    }
    // ── Normal: compute LCS ──
    const dp = lcsTable(oldLines, newLines);
    const ops = backtrack(dp, oldLines, newLines, oldLines.length, newLines.length);
    // ── Generate hunks ──
    const hunks = [];
    let oldLineNo = 0;
    let newLineNo = 0;
    let i = 0;
    while (i < ops.length) {
        // Skip context lines, counting them
        let ctxBefore = 0;
        while (i < ops.length && ops[i] === 0) {
            i++;
            oldLineNo++;
            newLineNo++;
            ctxBefore++;
        }
        // If we hit the end of ops, no changes to report
        if (i >= ops.length)
            break;
        // Collect a hunk: include context lines before
        const hunkLines = [];
        const hunkStartOld = Math.max(1, oldLineNo - ctxBefore + 1);
        const hunkStartNew = Math.max(1, newLineNo - ctxBefore + 1);
        // Add context lines before (backtrack ctxBefore lines)
        const ctxStart = Math.max(0, oldLineNo - ctxBefore);
        const ctxCount = oldLineNo - ctxStart;
        for (let c = 0; c < ctxCount; c++) {
            hunkLines.push({
                type: 'ctx',
                text: oldLines[ctxStart + c],
                oldLineNo: ctxStart + c + 1,
                newLineNo: ctxStart + c + 1,
            });
        }
        // Track local counts for hunk stats
        let hunkDel = 0;
        let hunkAdd = 0;
        // Collect changes
        while (i < ops.length && ops[i] !== 0) {
            if (ops[i] === 1) {
                // Delete
                hunkLines.push({
                    type: 'del',
                    text: oldLines[oldLineNo],
                    oldLineNo: oldLineNo + 1,
                });
                oldLineNo++;
                hunkDel++;
                i++;
            }
            else if (ops[i] === 2) {
                // Insert
                hunkLines.push({
                    type: 'add',
                    text: newLines[newLineNo],
                    newLineNo: newLineNo + 1,
                });
                newLineNo++;
                hunkAdd++;
                i++;
            }
        }
        // Collect context lines after (up to contextLines)
        let ctxAfter = 0;
        while (i < ops.length && ops[i] === 0 && ctxAfter < contextLines) {
            hunkLines.push({
                type: 'ctx',
                text: oldLines[oldLineNo],
                oldLineNo: oldLineNo + 1,
                newLineNo: newLineNo + 1,
            });
            oldLineNo++;
            newLineNo++;
            ctxAfter++;
            i++;
        }
        // Count remaining unchanged lines for hunk end position
        let remainingCtx = 0;
        const savedI = i;
        while (i < ops.length && ops[i] === 0) {
            remainingCtx++;
            i++;
        }
        // Reset i to after the context we already consumed
        i = savedI;
        // Skip the remaining context lines (they'll be in the next hunk or end)
        for (let c = 0; c < remainingCtx; c++) {
            oldLineNo++;
            newLineNo++;
        }
        i = savedI + remainingCtx;
        hunks.push({
            oldStart: hunkStartOld,
            oldLines: hunkDel + ctxCount + ctxAfter,
            newStart: hunkStartNew,
            newLines: hunkAdd + ctxCount + ctxAfter,
            lines: hunkLines,
        });
    }
    // ── Count totals ──
    let added = 0;
    let removed = 0;
    for (const hunk of hunks) {
        for (const line of hunk.lines) {
            if (line.type === 'add')
                added++;
            else if (line.type === 'del')
                removed++;
        }
    }
    return { added, removed, hunks };
}
/**
 * Create a diff result from a write operation (all new content).
 */
export function writeDiff(content) {
    const lines = content === '' ? [] : content.split('\n');
    if (lines.length === 0) {
        return { added: 0, removed: 0, hunks: [] };
    }
    const hunk = {
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: lines.length,
        lines: lines.map((text, idx) => ({
            type: 'add',
            text,
            newLineNo: idx + 1,
        })),
    };
    return { added: lines.length, removed: 0, hunks: [hunk] };
}
// ─── Git Diff Parser ──────────────────────────────────────────────
/**
 * Parse a git unified diff output string into a map of file path → DiffResult.
 * Supports modified files, new files, and deleted files with multiple hunks each.
 */
export function parseGitDiffOutput(gitDiffOutput) {
    const result = new Map();
    const lines = gitDiffOutput.split('\n');
    let currentFile = null;
    let hunks = [];
    let totalAdded = 0;
    let totalRemoved = 0;
    // Current hunk being built
    let hunkLines = [];
    let hunkOldStart = 0;
    let hunkOldLines = 0;
    let hunkNewStart = 0;
    let hunkNewLines = 0;
    let inHunk = false;
    let pendingDeleteFile = null;
    function flushHunk() {
        if (!inHunk || hunkLines.length === 0)
            return;
        hunks.push({
            oldStart: hunkOldStart,
            oldLines: hunkOldLines,
            newStart: hunkNewStart,
            newLines: hunkNewLines,
            lines: hunkLines,
        });
        hunkLines = [];
        inHunk = false;
    }
    function flushFile() {
        if (currentFile === null)
            return;
        flushHunk();
        if (hunks.length > 0) {
            result.set(currentFile, { added: totalAdded, removed: totalRemoved, hunks });
        }
        currentFile = null;
        hunks = [];
        totalAdded = 0;
        totalRemoved = 0;
        pendingDeleteFile = null;
    }
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('diff --git ')) {
            flushFile();
        }
        else if (line.startsWith('--- a/')) {
            pendingDeleteFile = line.slice(6);
        }
        else if (line.startsWith('+++ b/')) {
            const path = line.slice(6);
            if (path === '/dev/null') {
                currentFile = pendingDeleteFile;
            }
            else {
                currentFile = path;
            }
        }
        else if (line.startsWith('@@ ')) {
            flushHunk();
            const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
            if (m) {
                hunkOldStart = parseInt(m[1]);
                hunkOldLines = parseInt(m[2] || '1');
                hunkNewStart = parseInt(m[3]);
                hunkNewLines = parseInt(m[4] || '1');
                hunkLines = [];
                inHunk = true;
            }
        }
        else if (inHunk) {
            if (line.startsWith('+')) {
                hunkLines.push({ type: 'add', text: line.slice(1) });
                totalAdded++;
            }
            else if (line.startsWith('-')) {
                hunkLines.push({ type: 'del', text: line.slice(1) });
                totalRemoved++;
            }
            else if (line.startsWith(' ')) {
                hunkLines.push({ type: 'ctx', text: line.slice(1) });
            }
            // Skip git annotations like "\ No newline at end of file"
        }
    }
    flushFile();
    return result;
}
/**
 * Run `git diff` in the given working directory and return a map of
 * changed files → DiffResult. Captures both unstaged and staged changes.
 *
 * Thread-safe in the sense that it does not mutate any shared state;
 * each call runs independent git processes.
 *
 * Returns an empty map if:
 *  - `cwd` is not a git repository
 *  - git is not installed or unavailable
 *  - there are no uncommitted changes
 */
export function getGitDiffMap(cwd) {
    const map = new Map();
    // Unstaged changes
    try {
        const out = execFileSync('git', ['diff', '--no-color'], {
            cwd,
            encoding: 'utf-8',
            timeout: 5000,
            maxBuffer: 10 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        if (out.trim()) {
            const parsed = parseGitDiffOutput(out);
            for (const [k, v] of parsed)
                map.set(k, v);
        }
    }
    catch {
        // Not a git repo, git unavailable, or no changes
    }
    // Staged changes
    try {
        const out = execFileSync('git', ['diff', '--cached', '--no-color'], {
            cwd,
            encoding: 'utf-8',
            timeout: 5000,
            maxBuffer: 10 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        if (out.trim()) {
            const parsed = parseGitDiffOutput(out);
            for (const [k, v] of parsed) {
                if (map.has(k)) {
                    const existing = map.get(k);
                    existing.hunks.push(...v.hunks);
                    existing.added += v.added;
                    existing.removed += v.removed;
                }
                else {
                    map.set(k, v);
                }
            }
        }
    }
    catch {
        // Not a git repo, git unavailable, or no changes
    }
    return map;
}
//# sourceMappingURL=diff.js.map