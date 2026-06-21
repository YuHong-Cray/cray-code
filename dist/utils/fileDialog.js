/**
 * fileDialog.ts — Native OS file picker for Cray Code.
 *
 * On Windows: uses PowerShell System.Windows.Forms.OpenFileDialog (TopMost)
 * On macOS: uses osascript 'choose file'
 * On Linux: uses zenity --file-selection
 */
import { execFileSync } from 'child_process';
import { writeFileSync, existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
/**
 * Open a native file selection dialog.
 * @param filter 'image' to filter for image files, 'all' for all files
 * @returns selected file path, or null if cancelled
 */
export function openFileDialog(filter = 'all') {
    try {
        if (process.platform === 'win32')
            return winDialog(filter);
        if (process.platform === 'darwin')
            return macDialog(filter);
        return linuxDialog(filter);
    }
    catch {
        return null;
    }
}
// ─── Windows ─────────────────────────────────────────────────────
function winDialog(filter) {
    const filterSpec = filter === 'image'
        ? '"Image files (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg)|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg|All files (*.*)|*.*"'
        : '"All files (*.*)|*.*"';
    const script = `
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.OpenFileDialog
$f.Filter = ${filterSpec}
$f.Multiselect = $false
$null = $f.ShowDialog((New-Object System.Windows.Forms.Form -Property @{TopMost=$true}))
if ($f.FileName) { Write-Output $f.FileName } else { Write-Output "__CANCEL__" }
`;
    const tmp = join(tmpdir(), `cray-fd-${Date.now()}.ps1`);
    try {
        writeFileSync(tmp, script, 'utf-8');
        const out = execFileSync('powershell', [
            '-NoProfile', '-NonInteractive',
            '-ExecutionPolicy', 'Bypass',
            '-File', tmp,
        ], { encoding: 'utf-8', timeout: 120000 });
        const r = out.trim();
        return r && r !== '__CANCEL__' ? r : null;
    }
    catch {
        return null;
    }
    finally {
        try {
            if (existsSync(tmp))
                unlinkSync(tmp);
        }
        catch { /* best-effort */ }
    }
}
// ─── macOS ───────────────────────────────────────────────────────
function macDialog(filter) {
    const typeOpt = filter === 'image'
        ? 'of type {"png","jpg","jpeg","gif","webp","bmp","svg"}'
        : '';
    try {
        const out = execFileSync('osascript', ['-e', `POSIX path of (choose file ${typeOpt})`], {
            encoding: 'utf-8', timeout: 30000,
        });
        const r = out.trim();
        return r || null;
    }
    catch {
        return null;
    }
}
// ─── Linux ───────────────────────────────────────────────────────
function linuxDialog(filter) {
    const args = ['--file-selection', '--title=Select a file'];
    if (filter === 'image') {
        args.push('--file-filter=Images | *.png *.jpg *.jpeg *.gif *.webp *.bmp *.svg');
    }
    try {
        const out = execFileSync('zenity', args, { encoding: 'utf-8', timeout: 30000 });
        return out.trim() || null;
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=fileDialog.js.map