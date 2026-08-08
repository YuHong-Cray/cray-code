/**
 * WebSearchTool — Real web search capability for Cray Code.
 *
 * Uses DuckDuckGo HTML search (free, no API key required).
 * Falls back to instant answer API when HTML search fails.
 * Supports domain filtering (allowed/blocked) and result limits.
 *
 * Since Cray Code supports multiple providers (DeepSeek, OpenAI, etc.),
 * we use a direct web search implementation that works with any provider.
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
import { webSearch } from '../utils/webSearch.js';
export const WEB_SEARCH_TOOL_NAME = 'web_search';
const inputSchema = z.object({
    query: z.string().min(2).describe('The search query to use'),
    max_results: z.number().optional().default(5).describe('Maximum number of search results to return (1-20)'),
    allowed_domains: z.array(z.string()).optional().describe('Only include results from these domains'),
    blocked_domains: z.array(z.string()).optional().describe('Exclude results from these domains'),
});
export const WebSearchTool = buildTool({
    name: WEB_SEARCH_TOOL_NAME,
    aliases: ['search_web', 'internet_search'],
    searchHint: 'web search internet query find information online',
    inputSchema,
    async description(input) {
        return `Search web: "${input.query}"`;
    },
    userFacingName() {
        return 'WebSearch';
    },
    isReadOnly() {
        return true;
    },
    isConcurrencySafe() {
        return true;
    },
    async checkPermissions() {
        return { behavior: 'passthrough' };
    },
    async call(input, context) {
        try {
            const { results, backend, error } = await webSearch({
                query: input.query,
                maxResults: input.max_results ?? 5,
            });
            if (results.length === 0) {
                const msg = error
                    ? `No results found for "${input.query}". ${error}`
                    : `No results found for "${input.query}". Try a more specific query.`;
                return { data: msg, content: msg, title: `Search: "${input.query}" (0 results)` };
            }
            // Apply domain filters
            let filtered = results;
            if (input.allowed_domains?.length) {
                const allowed = new Set(input.allowed_domains.map((d) => d.toLowerCase()));
                filtered = filtered.filter((r) => {
                    try {
                        return allowed.has(new URL(r.url).hostname.replace(/^www\./, '').toLowerCase());
                    }
                    catch {
                        return false;
                    }
                });
            }
            if (input.blocked_domains?.length) {
                const blocked = new Set(input.blocked_domains.map((d) => d.toLowerCase()));
                filtered = filtered.filter((r) => {
                    try {
                        return !blocked.has(new URL(r.url).hostname.replace(/^www\./, '').toLowerCase());
                    }
                    catch {
                        return true;
                    }
                });
            }
            const maxResults = Math.min(input.max_results ?? 5, 20);
            filtered = filtered.slice(0, maxResults);
            // Build output string (Claude Code style: title + snippet + URL per result)
            let output = `Web search results for "${input.query}" (via ${backend}):\n\n`;
            for (let i = 0; i < filtered.length; i++) {
                const r = filtered[i];
                output += `${i + 1}. ${r.title}\n`;
                output += `   ${r.snippet}\n`;
                output += `   URL: ${r.url}\n\n`;
            }
            output += `Found ${filtered.length} result${filtered.length > 1 ? 's' : ''}.`;
            if (filtered.length < results.length) {
                output += ` (${results.length - filtered.length} more filtered by domain rules)`;
            }
            return {
                data: output,
                content: output,
                title: `Search: "${input.query}" (${filtered.length} results)`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Search failed: ${err.message}`,
                isError: true,
                title: 'Search Error',
            };
        }
    },
    renderToolUseMessage(input) {
        return `Searching: "${input.query}"`;
    },
    async prompt() {
        return [
            '- WebSearchTool: Search the internet for current information.',
            '  Uses DuckDuckGo (free, no API key needed). Supports up to 20 results.',
            '  Use web_fetch after search to read specific pages. Prefer searching over guessing.',
        ].join('\n');
    },
});
//# sourceMappingURL=WebSearchTool.js.map