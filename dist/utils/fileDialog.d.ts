/**
 * fileDialog.ts — Native OS file picker for Cray Code.
 *
 * On Windows: uses PowerShell System.Windows.Forms.OpenFileDialog (TopMost)
 * On macOS: uses osascript 'choose file'
 * On Linux: uses zenity --file-selection
 */
type Filter = 'image' | 'all';
/**
 * Open a native file selection dialog.
 * @param filter 'image' to filter for image files, 'all' for all files
 * @returns selected file path, or null if cancelled
 */
export declare function openFileDialog(filter?: Filter): string | null;
export {};
//# sourceMappingURL=fileDialog.d.ts.map