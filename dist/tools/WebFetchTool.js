/**
 * WebFetchTool — Fetch and process web content for Cray Code.
 *
 * Security: blocks private/internal IP ranges to prevent SSRF.
 */
import { z } from 'zod';
import { resolve4 } from 'dns/promises';
import { isIP } from 'net';
import { buildTool } from '../Tool.js';
export const WEB_FETCH_TOOL_NAME = 'web_fetch';
const PRIVATE_RANGES = [
    { mask: 8, net: 10 << 24 | 0 << 16 | 0 << 8 | 0 }, // 10.0.0.0/8
    { mask: 12, net: 172 << 24 | 16 << 16 | 0 << 8 | 0 }, // 172.16.0.0/12
    { mask: 16, net: 192 << 24 | 168 << 16 | 0 << 8 | 0 }, // 192.168.0.0/16
    { mask: 16, net: 169 << 24 | 254 << 16 | 0 << 8 | 0 }, // 169.254.0.0/16
    { mask: 8, net: 127 << 24 | 0 << 16 | 0 << 8 | 0 }, // 127.0.0.0/8
    { mask: 8, net: 0 << 24 | 0 << 16 | 0 << 8 | 0 }, // 0.0.0.0/8
];
function ipToInt(ip) {
    const parts = ip.split('.').map(Number);
    return ((parts[0] ?? 0) << 24) | ((parts[1] ?? 0) << 16) | ((parts[2] ?? 0) << 8) | (parts[3] ?? 0);
}
function isPrivateIP(ip) {
    const int = ipToInt(ip);
    for (const { mask, net } of PRIVATE_RANGES) {
        const shift = 32 - mask;
        if ((int >> shift) === (net >> shift))
            return true;
    }
    return false;
}
async function resolveAndCheck(urlStr) {
    const url = new URL(urlStr);
    // Block IP-literal localhost/private addresses immediately
    if (isIP(url.hostname)) {
        if (isPrivateIP(url.hostname) || url.hostname === '::1') {
            throw new Error('Fetching from private/internal IP addresses is not allowed');
        }
        return url.href;
    }
    // Block .local and .internal TLDs (mDNS / link-local)
    const hostname = url.hostname.toLowerCase();
    if (hostname.endsWith('.local') || hostname.endsWith('.internal')) {
        throw new Error('Fetching from .local /.internal addresses is not allowed');
    }
    // Resolve hostname and check all resolved IPs
    try {
        const addresses = await resolve4(url.hostname);
        for (const addr of addresses) {
            if (isPrivateIP(addr)) {
                throw new Error(`Fetching from private/internal IP (${addr}) is not allowed`);
            }
        }
    }
    catch (err) {
        // Re-throw our own error messages, swallow DNS failures (let fetch handle them)
        if (err.message?.includes('not allowed'))
            throw err;
    }
    return url.href;
}
const inputSchema = z.object({
    url: z.string().url().describe('The URL to fetch'),
    prompt: z.string().describe('What information to extract from the page'),
});
export const WebFetchTool = buildTool({
    name: WEB_FETCH_TOOL_NAME,
    aliases: ['fetch', 'curl'],
    searchHint: 'web fetch http url download',
    inputSchema,
    description(input) {
        return `Fetch: ${input.url}`;
    },
    userFacingName() {
        return 'WebFetch';
    },
    isReadOnly() {
        return true;
    },
    isConcurrencySafe() {
        return true;
    },
    async checkPermissions(_input, _context) {
        return { behavior: 'passthrough' };
    },
    async call(input) {
        try {
            // SSRF guard: resolve hostname and block private/internal IPs
            const safeUrl = await resolveAndCheck(input.url);
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 30_000);
            const response = await fetch(safeUrl, {
                signal: controller.signal,
                headers: {
                    'User-Agent': 'CrayCode/1.0 (AI Agent)',
                    'Accept': 'text/html, text/plain, application/json',
                },
            });
            clearTimeout(timeout);
            if (!response.ok) {
                return {
                    data: '',
                    content: `HTTP ${response.status}: ${response.statusText} for ${input.url}`,
                    isError: true,
                    title: `WebFetch: ${response.status}`,
                };
            }
            const contentType = response.headers.get('content-type') || '';
            let content;
            if (contentType.includes('text/html')) {
                const html = await response.text();
                content = stripHtml(html);
            }
            else {
                content = await response.text();
            }
            // Truncate large responses
            const truncated = content.length > 50_000;
            if (truncated) {
                content = content.slice(0, 50_000) + '\n... [truncated at 50KB]';
            }
            return {
                data: content,
                content,
                truncated,
                title: `WebFetch: ${new URL(input.url).hostname}`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Fetch failed: ${err.name === 'AbortError' ? 'Request timed out' : err.message}`,
                isError: true,
                title: 'WebFetch Error',
            };
        }
    },
});
function stripHtml(html) {
    // Basic HTML to text conversion
    return html
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}
//# sourceMappingURL=WebFetchTool.js.map