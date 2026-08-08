/**
 * Web search utility for Cray Code.
 *
 * Primary: Bing HTML search (works worldwide, no API key required).
 * Fallback: DuckDuckGo Instant Answer API (Wikipedia summaries only).
 *
 * Parses results from HTML responses without external dependencies.
 */
export interface SearchResult {
    title: string;
    url: string;
    snippet: string;
}
export interface WebSearchOptions {
    query: string;
    maxResults?: number;
    signal?: AbortSignal;
}
/**
 * Perform a web search using the best available backend.
 * Primary: Bing (reliable, works worldwide).
 * Fallback: DuckDuckGo Instant Answer API.
 */
export declare function webSearch(opts: WebSearchOptions): Promise<{
    results: SearchResult[];
    backend: string;
    error?: string;
}>;
//# sourceMappingURL=webSearch.d.ts.map