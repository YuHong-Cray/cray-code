/**
 * WebFetchTool — Fetch and process web content for Cray Code.
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
export const WEB_FETCH_TOOL_NAME = 'web_fetch';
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
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 30_000);
            const response = await fetch(input.url, {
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