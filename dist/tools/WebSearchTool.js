/**
 * WebSearchTool — Web search capability for Cray Code.
 * Uses a configurable search backend (default: free API).
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
export const WEB_SEARCH_TOOL_NAME = 'web_search';
const inputSchema = z.object({
    query: z.string().min(2).describe('The search query'),
    max_results: z.number().optional().default(5).describe('Max results to return'),
});
export const WebSearchTool = buildTool({
    name: WEB_SEARCH_TOOL_NAME,
    aliases: ['search_web', 'ddg'],
    searchHint: 'web search internet query',
    inputSchema,
    async description(input) {
        return `Search: "${input.query}"`;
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
    async checkPermissions(_input, _context) {
        return { behavior: 'passthrough' };
    },
    async call(input) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 15_000);
            // Use DuckDuckGo Instant Answer API (free, no key required)
            const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(input.query)}&format=json&no_html=1&skip_disambig=1`;
            const response = await fetch(url, { signal: controller.signal });
            clearTimeout(timeout);
            const data = await response.json();
            const results = [];
            if (data.AbstractText) {
                results.push(`Summary: ${data.AbstractText}`);
            }
            if (data.AbstractURL) {
                results.push(`Source: ${data.AbstractURL}`);
            }
            if (data.RelatedTopics?.length) {
                results.push('\nRelated:');
                for (const topic of data.RelatedTopics.slice(0, input.max_results)) {
                    if (topic.Text) {
                        results.push(`- ${topic.Text} (${topic.FirstURL || ''})`);
                    }
                }
            }
            if (results.length === 0) {
                results.push(`No results found for "${input.query}". Try a different query.`);
            }
            const output = results.join('\n');
            return {
                data: output,
                content: output,
                title: `Search: ${input.query}`,
            };
        }
        catch (err) {
            return {
                data: '',
                content: `Search failed: ${err.name === 'AbortError' ? 'Timed out' : err.message}`,
                isError: true,
                title: 'Search Error',
            };
        }
    },
});
//# sourceMappingURL=WebSearchTool.js.map