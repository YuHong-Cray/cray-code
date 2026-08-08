/**
 * Web search utility for Cray Code.
 *
 * Primary: Bing HTML search (works worldwide, no API key required).
 * Fallback: DuckDuckGo Instant Answer API (Wikipedia summaries only).
 *
 * Parses results from HTML responses without external dependencies.
 */

// ─── Types ──────────────────────────────────────────────────────────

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

const SEARCH_TIMEOUT = 15_000;

// ─── Bing HTML Search (primary) ───────────────────────────────────

/**
 * Search using Bing HTML.
 * GET https://www.bing.com/search?q=<query>&count=<n>
 * Parses results from `<li class="b_algo">` blocks.
 */
async function searchBing(opts: WebSearchOptions): Promise<SearchResult[]> {
  const maxResults = opts.maxResults ?? 5;
  const url = `https://www.bing.com/search?q=${encodeURIComponent(opts.query)}&count=${Math.min(maxResults, 20)}`;

  const html = await fetchWithTimeout(url, SEARCH_TIMEOUT, opts.signal);
  return parseBingHtml(html, maxResults);
}

function parseBingHtml(html: string, maxResults: number): SearchResult[] {
  const results: SearchResult[] = [];

  // Bing wraps each result in <li class="b_algo">...</li>
  const algoRegex = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = algoRegex.exec(html)) !== null && results.length < maxResults) {
    const block = match[1];

    // Extract title + URL from <h2><a href="URL" ...>TITLE</a></h2>
    const linkMatch = block.match(/<h2[^>]*>.*?<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;

    let url = linkMatch[1];
    const title = stripHtmlTags(linkMatch[2]).trim();
    if (!title || !url) continue;

    // Clean up Bing redirect URLs
    if (url.startsWith('/')) {
      url = `https://www.bing.com${url}`;
    }

    // Extract snippet from <p> inside the caption area
    // Bing uses: <p class="b_lineclamp..."> or <div class="b_caption"><p>...</p></div>
    const snippetMatch = block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i)
      || block.match(/class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i)
      || block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? stripHtmlTags(snippetMatch[1]).trim() : '';

    results.push({ title, url, snippet });
  }

  return results;
}

// ─── DuckDuckGo Instant Answer (fallback) ─────────────────────────

async function searchDuckDuckGoInstant(opts: WebSearchOptions): Promise<SearchResult[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(opts.query)}&format=json&no_html=1&skip_disambig=1`;

  const text = await fetchWithTimeout(url, 10_000, opts.signal);
  const data = JSON.parse(text);
  const results: SearchResult[] = [];

  if (data.AbstractText) {
    results.push({
      title: data.Headline || 'Summary',
      url: data.AbstractURL || '',
      snippet: data.AbstractText,
    });
  }

  if (data.RelatedTopics?.length) {
    for (const topic of data.RelatedTopics.slice(0, opts.maxResults ?? 5)) {
      if (topic.Text) {
        results.push({
          title: topic.Text.split(' - ')[0] || topic.Text,
          url: topic.FirstURL || '',
          snippet: topic.Text,
        });
      }
    }
  }

  return results;
}

// ─── Fetch helper ─────────────────────────────────────────────────

async function fetchWithTimeout(url: string, timeoutMs: number, outerSignal?: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  // Link outer signal to inner
  const onOuterAbort = () => { controller.abort(); };
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return await response.text();
  } finally {
    clearTimeout(timeout);
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

// ─── HTML parsing helpers ─────────────────────────────────────────

function stripHtmlTags(str: string): string {
  return str
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Main Search Function ─────────────────────────────────────────

/**
 * Perform a web search using the best available backend.
 * Primary: Bing (reliable, works worldwide).
 * Fallback: DuckDuckGo Instant Answer API.
 */
export async function webSearch(opts: WebSearchOptions): Promise<{
  results: SearchResult[];
  backend: string;
  error?: string;
}> {
  // Try Bing first
  try {
    const results = await searchBing(opts);
    if (results.length > 0) {
      return { results, backend: 'bing' };
    }
  } catch (err: any) {
    // Bing failed — try fallback
  }

  // Fallback: DuckDuckGo Instant Answer
  try {
    const results = await searchDuckDuckGoInstant(opts);
    if (results.length > 0) {
      return { results, backend: 'duckduckgo-instant' };
    }
  } catch { /* both failed */ }

  return { results: [], backend: 'bing', error: 'Search failed. Check your internet connection.' };
}
