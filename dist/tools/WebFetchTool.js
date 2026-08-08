/**
 * WebFetchTool — Fetch and process web content for Cray Code.
 *
 * Security: blocks private/internal IP ranges to prevent SSRF.
 */
import { z } from 'zod';
import { lookup } from 'dns/promises';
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
function isPrivateIPv4(ip) {
    const int = ipToInt(ip);
    for (const { mask, net } of PRIVATE_RANGES) {
        const shift = 32 - mask;
        if ((int >> shift) === (net >> shift))
            return true;
    }
    return false;
}
/** Check an IPv6 address against private/link-local/mapped loopback ranges. */
function isPrivateIPv6(ip) {
    const lower = ip.toLowerCase();
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses —
    // apply the IPv4 private checks to the embedded IPv4.
    const v4mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    const v4compat = lower.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
    if (v4mapped || v4compat) {
        return isPrivateIPv4((v4mapped ?? v4compat)?.[1] ?? '');
    }
    // Hex-form mapped (::ffff:7f00:1 → 127.0.0.1). Convert the two hex groups to
    // a dotted IPv4 and run the IPv4 checks.
    const v4mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4mappedHex) {
        const hi = parseInt(v4mappedHex[1], 16);
        const lo = parseInt(v4mappedHex[2], 16);
        const embedded = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIPv4(embedded);
    }
    return (lower === '::1' || // loopback
        lower === '::' || // unspecified
        lower.startsWith('fc') || lower.startsWith('fd') || // fc00::/7 — ULA
        lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb') // fe80::/10 — link-local
    );
}
function isPrivateIP(ip) {
    return isIP(ip) === 6 ? isPrivateIPv6(ip) : isPrivateIPv4(ip);
}
async function resolveAndCheck(urlStr) {
    const url = new URL(urlStr);
    // Block IP-literal localhost/private addresses immediately (both IPv4 & IPv6)
    if (isIP(url.hostname)) {
        if (isPrivateIP(url.hostname)) {
            throw new Error('Fetching from private/internal IP addresses is not allowed');
        }
        return url.href;
    }
    // Block .local and .internal TLDs (mDNS / link-local)
    const hostname = url.hostname.toLowerCase();
    if (hostname.endsWith('.local') || hostname.endsWith('.internal')) {
        throw new Error('Fetching from .local /.internal addresses is not allowed');
    }
    // Resolve hostname to ALL addresses (IPv4 + IPv6) and block any private one.
    // Using `lookup(all: true)` instead of `resolve4` ensures IPv6-only hostnames
    // don't slip past the check (resolve4 throws for AAAA-only records, which the
    // old code swallowed, letting fetch() reach a private IPv6 target).
    const addresses = await lookup(url.hostname, { all: true });
    for (const { address } of addresses) {
        if (isPrivateIP(address)) {
            throw new Error(`Fetching from private/internal IP (${address}) is not allowed`);
        }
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