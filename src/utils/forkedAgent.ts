/**
 * forkedAgent.ts — Forked agent execution with limited tool support.
 *
 * Creates a lightweight agent call that shares the main conversation's
 * prompt context for cache reuse. Used by /btw side questions.
 * Supports web_search and web_fetch tools for information lookup.
 */

import type { ToolUseContext } from '../Tool.js';
import type { Message, TokenUsage, ContentBlock, ToolUseContent } from '../types/message.js';

// ─── Cache-Safe Parameters ───────────────────────────────────────────

export interface CacheSafeParams {
  systemPrompt: string;
  userContext: string;
  systemContext: string;
  toolUseContext: ToolUseContext;
  forkContextMessages: Message[];
}

let lastCacheSafeParams: CacheSafeParams | null = null;

export function getLastCacheSafeParams(): CacheSafeParams | null {
  return lastCacheSafeParams;
}

export function setLastCacheSafeParams(params: CacheSafeParams): void {
  lastCacheSafeParams = params;
}

// ─── Forked Agent Execution ──────────────────────────────────────────

export interface ForkedAgentInput {
  promptMessages: Message[];
  cacheSafeParams: CacheSafeParams;
  canUseTool?: (toolName: string) => Promise<{ behavior: 'allow' | 'deny'; message?: string }>;
  querySource?: string;
  forkLabel?: string;
  maxTurns?: number;
  skipCacheWrite?: boolean;
}

export interface ForkedAgentResult {
  messages: Message[];
  totalUsage: TokenUsage;
}

/**
 * Build minimal tool schemas for the fork agent's API call.
 * Only web_search and web_fetch are exposed.
 */
function getForkToolSchemas(provider: string): any[] {
  if (provider === 'anthropic') {
    return [
      {
        name: 'web_search',
        description: 'Search the web for information. Returns a list of search results with titles, URLs, and snippets.',
        input_schema: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Search query' } },
          required: ['query'],
        },
      },
      {
        name: 'web_fetch',
        description: 'Fetch and read the content of a web page. Returns the page content as markdown.',
        input_schema: {
          type: 'object',
          properties: { url: { type: 'string', description: 'URL to fetch' } },
          required: ['url'],
        },
      },
    ];
  }
  // OpenAI-compatible format
  return [
    {
      type: 'function',
      function: {
        name: 'web_search',
        description: 'Search the web for information.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Search query' } },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'web_fetch',
        description: 'Fetch a web page.',
        parameters: {
          type: 'object',
          properties: { url: { type: 'string', description: 'URL to fetch' } },
          required: ['url'],
        },
      },
    },
  ];
}

/**
 * Execute a tool call for the forked agent.
 */
async function executeForkTool(
  toolName: string,
  input: Record<string, unknown>,
  toolUseContext: ToolUseContext,
): Promise<{ content: string; isError: boolean }> {
  // Only web_search and web_fetch are available
  if (toolName === 'web_search' || toolName === 'web_fetch') {
    // These tools are registered in the main tool pool — use them directly
    const { WebSearchTool, WebFetchTool } = await import('../tools/index.js');
    const tool = toolName === 'web_search' ? WebSearchTool : WebFetchTool;
    try {
      const result = await tool.call(input as any, toolUseContext);
      const content = result.content ?? JSON.stringify(result.data);
      return { content, isError: result.isError ?? false };
    } catch (err: any) {
      return { content: `Error: ${err.message}`, isError: true };
    }
  }
  return { content: `Tool "${toolName}" not available in side question.`, isError: true };
}

/**
 * Run a forked agent — lightweight agent call with limited web tools.
 * Shares the main conversation context for prompt cache reuse.
 */
export async function runForkedAgent(
  input: ForkedAgentInput,
): Promise<ForkedAgentResult> {
  const {
    promptMessages,
    cacheSafeParams,
    canUseTool,
    forkLabel = 'fork',
    maxTurns = 2,
  } = input;

  const { toolUseContext, systemPrompt, forkContextMessages } = cacheSafeParams;
  const modelConfig = toolUseContext.modelConfig;
  const provider = modelConfig.provider;
  const model = modelConfig.model;
  const apiKey = modelConfig.apiKey;

  // Build full prompt
  const fullSystemPrompt = [
    systemPrompt,
    `Working directory: ${toolUseContext.cwd}`,
    `Date: ${new Date().toISOString().split('T')[0]}`,
    `You are a Cray Code ${forkLabel} — answer the user's question. You may use web_search and web_fetch tools if needed. Keep responses concise.`,
  ].join('\n');

  const messages: Message[] = [];
  const toolSchemas = getForkToolSchemas(provider);

  // Build conversation
  const conversation: Array<{ role: string; content: any }> = [
    ...forkContextMessages.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string'
        ? m.content
        : (m.content as any[]).map((c: any) => {
            if (c.type === 'text') return { type: 'text', text: c.text };
            if (c.type === 'tool_use') return { type: 'tool_use', id: c.id, name: c.name, input: c.input };
            if (c.type === 'tool_result') return { type: 'tool_result', tool_use_id: c.tool_use_id, content: c.content };
            return { type: 'text', text: JSON.stringify(c) };
          }),
    })),
    ...promptMessages.map((m) => ({
      role: 'user' as const,
      content: typeof m.content === 'string' ? m.content : m.content,
    })),
  ];

  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  // Multi-turn loop with web tool support
  for (let turn = 0; turn < maxTurns; turn++) {
    try {
      const response = await callLLMForked({
        provider, model, apiKey,
        baseUrl: modelConfig.baseUrl,
        systemPrompt: fullSystemPrompt,
        messages: conversation,
        tools: turn === 0 ? toolSchemas : [], // tools only first turn
        maxTokens: modelConfig.maxTokens,
        abortSignal: toolUseContext.abortSignal,
      });

      totalInputTokens += response.usage.inputTokens;
      totalOutputTokens += response.usage.outputTokens;

      // Check tool calls
      if (response.toolCalls && response.toolCalls.length > 0) {
        // Build assistant message with tool calls
        const aCont: ContentBlock[] = [];
        if (response.text) aCont.push({ type: 'text', text: response.text });
        aCont.push(...response.toolCalls);

        conversation.push({
          role: 'assistant',
          content: [
            ...(response.text ? [{ type: 'text', text: response.text }] : []),
            ...response.toolCalls.map(tc => ({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input })),
          ],
        });

        // Execute tools
        const results: Array<{ toolUseId: string; content: string; isError: boolean }> = [];
        for (const tc of response.toolCalls) {
          // Check permission
          if (canUseTool) {
            const perm = await canUseTool(tc.name);
            if (perm.behavior === 'deny') {
              results.push({ toolUseId: tc.id, content: perm.message || 'Denied.', isError: true });
              continue;
            }
          }
          // Execute
          const result = await executeForkTool(tc.name, tc.input, toolUseContext);
          results.push({ toolUseId: tc.id, content: result.content, isError: result.isError });
        }

        // Feed back
        conversation.push({
          role: 'user',
          content: results.map(r => ({
            type: 'tool_result',
            tool_use_id: r.toolUseId,
            content: r.content,
            is_error: r.isError,
          })),
        });

        continue; // next turn for final answer
      }

      // No tool calls — final response
      const finalContent: ContentBlock[] = [];
      if (response.thinking) finalContent.push({ type: 'thinking', thinking: response.thinking, signature: '' });
      if (response.text) finalContent.push({ type: 'text', text: response.text });

      messages.push({
        role: 'assistant',
        id: `fork-${Date.now()}-${turn}`,
        timestamp: Date.now(),
        model,
        stopReason: (response as any).stopReason ?? 'end_turn',
        usage: response.usage,
        content: finalContent,
      });
      return {
        messages,
        totalUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
      };

    } catch (err: any) {
      messages.push({
        role: 'assistant',
        id: `fork-err-${Date.now()}`,
        timestamp: Date.now(),
        model,
        stopReason: 'end_turn' as any,
        usage: { inputTokens: 0, outputTokens: 0 },
        content: [{ type: 'text', text: `Side question failed: ${err.message}` }],
      } as any);
      break;
    }
  }

  return {
    messages,
    totalUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
  };
}

// ─── LLM call for forked agent (supports tools) ─────────────────────

interface LLMCallForkedInput {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  systemPrompt: string;
  messages: Array<{ role: string; content: any }>;
  tools: any[];
  maxTokens: number;
  abortSignal: AbortSignal;
}

async function callLLMForked(input: LLMCallForkedInput): Promise<{
  text: string | null;
  thinking: string | null;
  toolCalls: ToolUseContent[] | null;
  usage: TokenUsage;
}> {
  const { provider, model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal } = input;
  const baseUrl = input.baseUrl || getDefaultBaseUrl(provider);

  if (provider === 'anthropic') {
    return callAnthropicForked({ model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal });
  }
  return callOpenAIForked({ model, apiKey, baseUrl, systemPrompt, messages, tools, maxTokens, abortSignal });
}

function getDefaultBaseUrl(provider: string): string {
  switch (provider) {
    case 'ollama': return 'http://localhost:11434/v1';
    case 'openai': return 'https://api.openai.com/v1';
    case 'openrouter': return 'https://openrouter.ai/api/v1';
    case 'deepseek': return 'https://api.deepseek.com/v1';
    default: return '';
  }
}

async function callAnthropicForked(input: {
  model: string; apiKey: string; systemPrompt: string;
  messages: Array<{ role: string; content: any }>; tools: any[]; maxTokens: number; abortSignal: AbortSignal;
}) {
  const { model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal } = input;

  const antMessages = messages.map((m) => {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (typeof m.content === 'string') return { role, content: m.content };
    if (Array.isArray(m.content)) {
      return {
        role,
        content: m.content.map((c: any) => {
          switch (c.type) {
            case 'text': return { type: 'text', text: String(c.text ?? '') };
            case 'tool_use': return { type: 'tool_use', id: String(c.id ?? ''), name: String(c.name ?? ''), input: c.input ?? {} };
            case 'tool_result': return { type: 'tool_result', tool_use_id: String(c.tool_use_id ?? ''), content: String(c.content ?? '') };
            default: return { type: 'text', text: JSON.stringify(c) };
          }
        }),
      };
    }
    return { role, content: String(m.content) };
  });

  const body: any = {
    model,
    max_tokens: maxTokens || 4096,
    system: systemPrompt,
    messages: antMessages,
  };
  if (tools.length > 0) body.tools = tools;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
    signal: abortSignal,
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const data: any = await res.json();
  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const toolCalls: ToolUseContent[] = [];

  for (const block of data.content) {
    if (block.type === 'text') textParts.push(block.text);
    else if (block.type === 'thinking') thinkingParts.push(block.thinking);
    else if (block.type === 'tool_use') {
      toolCalls.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
    }
  }

  return {
    text: textParts.join('') || null,
    thinking: thinkingParts.length > 0 ? thinkingParts.join('\n') : null,
    toolCalls: toolCalls.length > 0 ? toolCalls : null,
    usage: { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 },
  };
}

async function callOpenAIForked(input: {
  model: string; apiKey: string; baseUrl: string; systemPrompt: string;
  messages: Array<{ role: string; content: any }>; tools: any[]; maxTokens: number; abortSignal: AbortSignal;
}) {
  const { model, apiKey, baseUrl, systemPrompt, messages, tools, maxTokens, abortSignal } = input;
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  const oaiMessages: any[] = [{ role: 'system', content: systemPrompt }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      oaiMessages.push({ role: m.role, content: m.content });
    } else if (Array.isArray(m.content)) {
      const textParts: string[] = [];
      for (const c of m.content) {
        if (c.type === 'text') textParts.push(c.text ?? '');
        else if (c.type === 'tool_result') {
          oaiMessages.push({ role: 'tool', tool_call_id: c.tool_use_id, content: c.content });
        }
      }
      if (textParts.length) oaiMessages.push({ role: m.role, content: textParts.join('') });
    }
  }

  const body: any = {
    model, messages: oaiMessages, max_tokens: maxTokens || 4096, temperature: 0.7,
  };
  if (tools.length > 0) { body.tools = tools; body.tool_choice = 'auto'; }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (baseUrl.includes('openrouter.ai')) {
    headers['Authorization'] = `Bearer ${apiKey}`;
    headers['HTTP-Referer'] = 'https://github.com/cray-code';
    headers['X-Title'] = 'Cray Code';
  } else if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: abortSignal });
  if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const data: any = await res.json();
  const msg = data.choices?.[0]?.message;
  const thinking = msg?.reasoning_content || msg?.reasoning || null;
  const toolCalls: ToolUseContent[] = [];
  if (msg?.tool_calls) {
    for (const tc of msg.tool_calls) {
      let inp: Record<string, unknown> = {};
      try { inp = JSON.parse(tc.function?.arguments || '{}'); } catch { inp = { raw: tc.function?.arguments }; }
      toolCalls.push({ type: 'tool_use', id: tc.id, name: tc.function?.name, input: inp });
    }
  }

  return {
    text: msg?.content || null,
    thinking,
    toolCalls: toolCalls.length > 0 ? toolCalls : null,
    usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
  };
}
