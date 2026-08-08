/**
 * llm.ts — Unified streaming LLM dispatcher.
 *
 * Replaces the scattered callLLM/callLLMStreaming/callA/callO functions
 * in query.ts and queryStream.ts with a single async generator that yields
 * typed streaming events for all providers.
 *
 * Claude Code pattern: query.ts:181-199 defines LLM stream event types
 * that the query loop yields; here we produce the same event taxonomy.
 */
import { sanitizeContent } from '../utils/contentSanitizer.js';
// ─── Main Dispatcher ──────────────────────────────────────────────────────
/**
 * Stream response from the LLM provider.
 * Every provider yields the unified LLMStreamEvent types.
 *
 * Usage:
 *   for await (const event of streamLLM(params)) {
 *     // dispatch to query loop state machine
 *   }
 */
export async function* streamLLM(params) {
    const { provider } = params;
    switch (provider) {
        case 'ollama':
            yield* streamOpenAICompatible({
                ...params,
                baseUrl: params.baseUrl || 'http://localhost:11434/v1',
            });
            return;
        case 'openai':
            yield* streamOpenAICompatible({
                ...params,
                baseUrl: params.baseUrl || 'https://api.openai.com/v1',
            });
            return;
        case 'openrouter':
            yield* streamOpenAICompatible({
                ...params,
                baseUrl: params.baseUrl || 'https://openrouter.ai/api/v1',
            });
            return;
        case 'deepseek':
            yield* streamOpenAICompatible({
                ...params,
                baseUrl: params.baseUrl || 'https://api.deepseek.com/v1',
            });
            return;
        case 'custom':
            yield* streamOpenAICompatible(params);
            return;
        default:
            yield* streamOpenAICompatible(params);
            return;
    }
}
/**
 * Convenience: accumulate the streaming events into a single LLMResponse.
 * Used when the caller only cares about the final assembled result
 * (e.g., for side-question /btw, or headless SDK mode).
 */
export async function streamLLMAccumulated(params) {
    const textParts = [];
    const thinkingParts = [];
    const toolBuf = new Map();
    const toolCalls = [];
    let thinkingStart = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason = 'end_turn';
    for await (const event of streamLLM(params)) {
        switch (event.type) {
            case 'message_start':
                inputTokens = event.usage?.input_tokens ?? 0;
                break;
            case 'content_block_start':
                if (event.content_block.type === 'tool_use') {
                    // Use event.index (not content_block.id) as the key — for
                    // OpenAI-compatible providers, index is a number while id is a
                    // provider-assigned string (e.g., "call_abc123"). content_block_stop
                    // also uses event.index, so keys must match.
                    toolBuf.set(String(event.index ?? ''), {
                        name: event.content_block.name,
                        input: '',
                    });
                }
                break;
            case 'content_block_delta':
                if (event.delta.type === 'text_delta') {
                    textParts.push(event.delta.text);
                }
                else if (event.delta.type === 'thinking_delta') {
                    if (!thinkingStart)
                        thinkingStart = Date.now();
                    thinkingParts.push(event.delta.thinking);
                }
                else if (event.delta.type === 'input_json_delta') {
                    const idx = String(event.index ?? '');
                    const b = toolBuf.get(idx);
                    if (b)
                        b.input += event.delta.partial_json;
                }
                break;
            case 'content_block_stop': {
                const b = toolBuf.get(String(event.index));
                if (b) {
                    let input = {};
                    try {
                        input = JSON.parse(b.input);
                    }
                    catch {
                        input = { raw: b.input };
                    }
                    toolCalls.push({
                        type: 'tool_use',
                        id: String(event.index),
                        name: b.name,
                        input,
                    });
                    toolBuf.delete(String(event.index));
                }
                break;
            }
            case 'message_delta':
                outputTokens = event.usage.output_tokens;
                stopReason = event.delta.stop_reason;
                break;
        }
    }
    return {
        text: textParts.join('') || null,
        thinking: thinkingParts.join('') || null,
        thinkingElapsed: thinkingStart > 0 ? Date.now() - thinkingStart : 0,
        toolCalls: toolCalls.length > 0 ? toolCalls : null,
        usage: { inputTokens, outputTokens },
        stopReason,
    };
}
// ─── OpenAI-Compatible Streaming ────────────────────────────────────────── ──────────────────────────────────────────
async function* streamOpenAICompatible(params) {
    const { model, apiKey, baseUrl, systemPrompt, messages, tools, maxTokens, abortSignal, provider } = params;
    const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
    const openaiMessages = [
        { role: 'system', content: systemPrompt },
        ...convertToOpenAIMessages(messages),
    ];
    const body = {
        model,
        messages: openaiMessages,
        max_tokens: maxTokens || 4096,
        temperature: 0.7,
        stream: true,
    };
    // stream_options is OpenAI-specific. DeepSeek and other providers may
    // reject it (400) or silently ignore it. Only set for known supporters.
    if (provider === 'openai') {
        body.stream_options = { include_usage: true };
    }
    if (tools.length > 0) {
        body.tools = tools.map((t) => ({
            type: 'function',
            function: {
                name: t.name,
                description: t.description,
                parameters: t.input_schema,
            },
        }));
        body.tool_choice = 'auto';
    }
    const headers = { 'Content-Type': 'application/json' };
    if (baseUrl.includes('openrouter.ai')) {
        headers['Authorization'] = `Bearer ${apiKey}`;
        headers['HTTP-Referer'] = 'https://github.com/cray-code';
        headers['X-Title'] = 'Cray Code';
    }
    else if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
    }
    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: abortSignal,
    });
    if (!response.ok) {
        const errText = await response.text().catch(() => 'Unknown error');
        const detail = errText.length > 500 ? errText.slice(0, 500) + '…' : errText;
        yield { type: 'error', message: `API ${response.status}: ${detail}` };
        return;
    }
    const reader = response.body?.getReader();
    if (!reader) {
        yield { type: 'error', message: 'No response stream' };
        return;
    }
    const decoder = new TextDecoder();
    let buffer = '';
    // Track tool call indices seen during the stream. Each tool call must get a
    // matching content_block_stop event so query.ts can finalize its input JSON
    // and move it to respToolCalls. Without this, tool calls are silently dropped
    // for ALL OpenAI-compatible providers (DeepSeek, OpenAI, OpenRouter, Ollama).
    const toolIndicesSeen = new Set();
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done)
                break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data: '))
                    continue;
                const json = trimmed.slice(6);
                if (!json || json === '[DONE]')
                    continue;
                let event;
                try {
                    event = JSON.parse(json);
                }
                catch {
                    continue;
                }
                const choice = event.choices?.[0];
                const delta = choice?.delta;
                // Handle usage-only chunks (OpenAI stream_options: { include_usage: true })
                if (!delta && event.usage) {
                    // Usage-only chunk — accumulated for the final message
                    continue;
                }
                if (!delta)
                    continue;
                // Thinking/Reasoning (DeepSeek, OpenAI o1, etc.)
                const reasoning = delta.reasoning_content || delta.reasoning;
                if (reasoning) {
                    yield {
                        type: 'content_block_delta',
                        index: 0,
                        delta: { type: 'thinking_delta', thinking: reasoning },
                    };
                }
                // Regular text
                if (delta.content) {
                    yield {
                        type: 'content_block_delta',
                        index: 0,
                        delta: { type: 'text_delta', text: delta.content },
                    };
                }
                // Tool calls
                if (delta.tool_calls) {
                    for (const tc of delta.tool_calls) {
                        const idx = tc.index ?? 0;
                        toolIndicesSeen.add(idx);
                        if (tc.function?.name) {
                            // New tool call — content_block_start
                            yield {
                                type: 'content_block_start',
                                index: idx,
                                content_block: {
                                    type: 'tool_use',
                                    id: tc.id || '',
                                    name: tc.function.name,
                                    input: {},
                                },
                            };
                        }
                        if (tc.function?.arguments) {
                            // Tool input streaming
                            yield {
                                type: 'content_block_delta',
                                index: idx,
                                delta: {
                                    type: 'input_json_delta',
                                    partial_json: tc.function.arguments,
                                },
                            };
                        }
                    }
                }
                // Finish reason
                if (choice?.finish_reason) {
                    const stopReason = choice.finish_reason === 'tool_calls'
                        ? 'tool_use'
                        : choice.finish_reason;
                    yield {
                        type: 'message_delta',
                        delta: { stop_reason: stopReason },
                        usage: { output_tokens: 0 },
                    };
                }
            }
        }
    }
    finally {
        reader.releaseLock();
    }
    // Yield content_block_stop for every tool call seen during the stream.
    // Without these, query.ts never moves tool data from its temporary buffer
    // to respToolCalls — and the model's tool calls are silently discarded.
    for (const idx of toolIndicesSeen) {
        yield { type: 'content_block_stop', index: idx };
    }
    yield { type: 'message_stop' };
}
function convertToOpenAIMessages(msgs) {
    const out = [];
    for (const m of msgs) {
        if (m.role === 'user') {
            if (typeof m.content === 'string') {
                out.push({ role: 'user', content: sanitizeContent(m.content) });
                continue;
            }
            if (Array.isArray(m.content)) {
                const toolResults = [];
                const contentBlocks = [];
                for (const c of m.content) {
                    if (c.type === 'tool_result') {
                        toolResults.push({
                            role: 'tool',
                            tool_call_id: String(c.tool_use_id ?? ''),
                            content: sanitizeContent(String(c.content ?? '')),
                        });
                    }
                    else if (c.type === 'text') {
                        contentBlocks.push({ type: 'text', text: sanitizeContent(String(c.text ?? '')) });
                    }
                    else if (c.type === 'image') {
                        contentBlocks.push({
                            type: 'image_url',
                            image_url: {
                                url: c.source?.data
                                    ? `data:${c.source.media_type || 'image/png'};base64,${c.source.data}`
                                    : '',
                            },
                        });
                    }
                }
                if (toolResults.length > 0)
                    out.push(...toolResults);
                if (contentBlocks.length > 0)
                    out.push({ role: 'user', content: contentBlocks });
            }
        }
        else if (m.role === 'assistant') {
            if (typeof m.content === 'string') {
                out.push({ role: 'assistant', content: sanitizeContent(m.content) });
                continue;
            }
            if (Array.isArray(m.content)) {
                const textParts = [];
                const thinkingParts = [];
                const toolCalls = [];
                for (const c of m.content) {
                    if (c.type === 'text') {
                        textParts.push(sanitizeContent(String(c.text ?? '')));
                    }
                    else if (c.type === 'thinking') {
                        // DeepSeek (and other thinking-aware providers) requires
                        // reasoning_content to be passed back on subsequent turns.
                        // Without this, the API returns 400: "reasoning_content must
                        // be passed back to the API."
                        thinkingParts.push(String(c.thinking ?? ''));
                    }
                    else if (c.type === 'tool_use') {
                        toolCalls.push({
                            id: String(c.id ?? ''),
                            type: 'function',
                            function: {
                                name: String(c.name ?? ''),
                                arguments: JSON.stringify(c.input ?? {}),
                            },
                        });
                    }
                }
                const msg = { role: 'assistant' };
                if (textParts.length > 0)
                    msg.content = textParts.join('');
                // Pass reasoning_content back to the API (required by DeepSeek).
                if (thinkingParts.length > 0)
                    msg.reasoning_content = thinkingParts.join('');
                if (toolCalls.length > 0)
                    msg.tool_calls = toolCalls;
                // DeepSeek requires `content` or `tool_calls` to be present on every
                // assistant message. A thinking-only message has neither — but we must
                // still send reasoning_content. Provide a minimal content placeholder
                // so the API accepts the message.
                if (!msg.content && !msg.tool_calls && msg.reasoning_content) {
                    msg.content = '';
                }
                out.push(msg);
            }
        }
    }
    return out;
}
//# sourceMappingURL=llm.js.map