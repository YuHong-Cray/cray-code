/**
 * contentSanitizer.ts — Sanitize content strings before sending to LLM APIs.
 *
 * Tool results (ReadTool file content, BashTool output, GrepTool matches) may
 * contain literal backslash-u sequences like `\u00` (found in regex patterns,
 * string literals, etc.). After JSON.stringify serialization and API-side
 * deserialization, these are interpreted as incomplete JSON unicode escapes
 * and rejected with "unexpected end of hex escape".
 *
 * This sanitizer doubles the backslash before `u` in sequences that look
 * like incomplete unicode escapes, so the API validator sees `\\u` (escaped
 * backslash + literal `u`) instead of `\u` (start of a JSON unicode escape).
 */
/**
 * Sanitize content strings before sending to LLM APIs.
 *
 * The DeepSeek API does an extra unescape pass on content fields after JSON
 * parsing: `\\u` in the JSON body becomes `\u`, then is reinterpreted as a
 * JSON unicode escape.  When the hex digits after `\u` are incomplete (< 4),
 * this fails with "unexpected end of hex escape" at column N.
 *
 * What we fix:
 *   `\u00`       → `\\u00`   (incomplete hex digits → escaped backslash + u)
 *   `\u` at EOS  → `\\u`     (no hex digits → escaped backslash + u)
 *   `\uZZZZ`     → `\\uZZZZ` (non-hex chars → escaped backslash + u)
 *   `\x`         → `\\x`     (non-standard escape → escaped backslash + x)
 *
 * Left unchanged:
 *   `\\u00`      (already double-escaped)
 *   `A`  (valid 4-hex-digit unicode escape)
 *   `C:\Users\`  (backslash not followed by `u` or `x`)
 */
export function sanitizeContent(str) {
    // Replace `\u` not preceded by `\` and not followed by 4 hex digits
    str = str.replace(/(^|[^\\])\\(u)(?![\da-fA-F]{4})/g, '$1\\\\$2');
    // Replace `\x` not preceded by `\` (also a hex escape context, some APIs reject it)
    str = str.replace(/(^|[^\\])\\(x)(?![\da-fA-F]{2})/g, '$1\\\\$2');
    return str;
}
//# sourceMappingURL=contentSanitizer.js.map