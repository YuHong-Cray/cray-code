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
        case 'anthropic':
            yield* streamAnthropic(params);
            return;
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
// ─── Anthropic Streaming ──────────────────────────────────────────────────
async function* streamAnthropic(params) {
    const { model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal, thinkingBudget } = params;
    // ── Stream watchdog (Claude Code pattern) ────────────────────────────
    // Create a combined AbortController: respects external abortSignal AND
    // internal idle watchdog. 90s without a chunk → abort → non-streaming fallback.
    const IDLE_TIMEOUT_MS = 90_000;
    const STALL_WARNING_MS = 30_000;
    const streamController = new AbortController();
    let watchdogTimer = null;
    let lastChunkTime = Date.now();
    let stalled = false;
    const resetWatchdog = () => {
        if (watchdogTimer)
            clearTimeout(watchdogTimer);
        lastChunkTime = Date.now();
        stalled = false;
        watchdogTimer = setTimeout(() => {
            streamController.abort();
        }, IDLE_TIMEOUT_MS);
    };
    // Link external abort signal
    const onExternalAbort = () => streamController.abort();
    abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
    resetWatchdog();
    const url = 'https://api.anthropic.com/v1/messages';
    // ── Build request body with prompt caching (Claude Code pattern) ─────
    const anthropicMessages = convertToAnthropicMessages(messages);
    // Add cache_control breakpoints to last 2 messages for prompt caching
    const messagesWithCache = addCacheBreakpoints(anthropicMessages);
    // System prompt as content block with cache_control (instead of plain string)
    const systemBlocks = [
        {
            type: 'text',
            text: systemPrompt,
            cache_control: { type: 'ephemeral' },
        },
    ];
    const body = {
        model,
        max_tokens: maxTokens || 8192,
        stream: true,
        system: systemBlocks,
        messages: messagesWithCache,
    };
    // Enable extended thinking
    body.thinking = { type: 'enabled', budget_tokens: thinkingBudget ?? 4000 };
    // Tools with cache_control on last tool
    if (tools.length > 0) {
        const lastIdx = tools.length - 1;
        body.tools = tools.map((t, i) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
            ...(i === lastIdx ? { cache_control: { type: 'ephemeral' } } : {}),
        }));
    }
    // ── Streaming request ────────────────────────────────────────────────
    let response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(body),
            signal: streamController.signal,
        });
    }
    catch (fetchErr) {
        // Clean up
        if (watchdogTimer)
            clearTimeout(watchdogTimer);
        abortSignal?.removeEventListener('abort', onExternalAbort);
        // If aborted by watchdog (not by user), fall back to non-streaming
        if (fetchErr.name === 'AbortError' && !abortSignal?.aborted) {
            yield* nonStreamingAnthropicFallback({
                model, apiKey, systemPrompt, messages, tools,
                maxTokens, thinkingBudget,
            });
            return;
        }
        // User-initiated abort or other fetch error
        yield { type: 'error', message: `Anthropic API request failed: ${fetchErr.message}` };
        return;
    }
    if (!response.ok) {
        if (watchdogTimer)
            clearTimeout(watchdogTimer);
        abortSignal?.removeEventListener('abort', onExternalAbort);
        const errText = await response.text().catch(() => 'Unknown error');
        const detail = errText.length > 500 ? errText.slice(0, 500) + '…' : errText;
        yield { type: 'error', message: `Anthropic API ${response.status}: ${detail}` };
        return;
    }
    const reader = response.body?.getReader();
    if (!reader) {
        if (watchdogTimer)
            clearTimeout(watchdogTimer);
        abortSignal?.removeEventListener('abort', onExternalAbort);
        yield { type: 'error', message: 'No response stream' };
        return;
    }
    const decoder = new TextDecoder();
    let buffer = '';
    try {
        while (true) {
            let done = false;
            let value = new Uint8Array(0);
            try {
                const readResult = await reader.read();
                done = readResult.done;
                value = readResult.value;
            }
            catch (readErr) {
                // Reader was aborted — likely by watchdog (not user abort)
                if (readErr.name === 'AbortError' && !abortSignal?.aborted) {
                    yield { type: 'error', message: 'Stream timed out after 90s of inactivity. The model may be overloaded.' };
                    return;
                }
                throw readErr;
            }
            resetWatchdog(); // Got data — reset the idle timer
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            for (const line of lines) {
                if (!line.startsWith('data: '))
                    continue;
                const json = line.slice(6).trim();
                if (!json || json === '[DONE]')
                    continue;
                let event;
                try {
                    event = JSON.parse(json);
                }
                catch {
                    continue;
                }
                // ── Stall detection (Claude Code pattern) ─────────────────
                const now = Date.now();
                if (!stalled && (now - lastChunkTime) > STALL_WARNING_MS) {
                    stalled = true;
                    // Log only — don't interrupt the stream for minor stalls
                }
                switch (event.type) {
                    case 'message_start':
                        yield {
                            type: 'message_start',
                            usage: event.message?.usage ?? null,
                        };
                        break;
                    case 'content_block_start': {
                        const cb = event.content_block;
                        yield {
                            type: 'content_block_start',
                            index: event.index,
                            content_block: cb.type === 'tool_use'
                                ? { type: 'tool_use', id: cb.id, name: cb.name, input: {} }
                                : cb.type === 'thinking'
                                    ? { type: 'thinking', thinking: cb.thinking }
                                    : cb.type === 'redacted_thinking'
                                        ? { type: 'redacted_thinking', data: cb.data }
                                        : { type: 'text', text: cb.text ?? '' },
                        };
                        break;
                    }
                    case 'content_block_delta': {
                        const delta = event.delta;
                        if (delta.type === 'text_delta') {
                            yield { type: 'content_block_delta', index: event.index, delta: { type: 'text_delta', text: delta.text } };
                        }
                        else if (delta.type === 'thinking_delta') {
                            yield { type: 'content_block_delta', index: event.index, delta: { type: 'thinking_delta', thinking: delta.thinking } };
                        }
                        else if (delta.type === 'input_json_delta') {
                            yield { type: 'content_block_delta', index: event.index, delta: { type: 'input_json_delta', partial_json: delta.partial_json } };
                        }
                        else if (delta.type === 'signature_delta') {
                            yield { type: 'content_block_delta', index: event.index, delta: { type: 'signature_delta', signature: delta.signature } };
                        }
                        break;
                    }
                    case 'content_block_stop':
                        yield { type: 'content_block_stop', index: event.index };
                        break;
                    case 'message_delta':
                        yield {
                            type: 'message_delta',
                            delta: { stop_reason: event.delta?.stop_reason ?? 'end_turn' },
                            usage: { output_tokens: event.usage?.output_tokens ?? 0 },
                        };
                        break;
                    case 'message_stop':
                        yield { type: 'message_stop' };
                        break;
                }
            }
        }
    }
    finally {
        if (watchdogTimer)
            clearTimeout(watchdogTimer);
        abortSignal?.removeEventListener('abort', onExternalAbort);
        reader.releaseLock();
    }
}
// ─── Non-Streaming Fallback (Claude Code pattern) ──────────────────────────
/**
 * Fallback to non-streaming Anthropic request when the stream hangs
 * (watchdog timeout) or returns empty. Used as a recovery path.
 *
 * Claude Code reference: services/api/claude.ts nonStreamingRequest()
 */
async function* nonStreamingAnthropicFallback(params) {
    const { model, apiKey, systemPrompt, messages, tools, maxTokens, thinkingBudget } = params;
    const url = 'https://api.anthropic.com/v1/messages';
    const body = {
        model,
        max_tokens: maxTokens || 8192,
        stream: false,
        system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
        messages: addCacheBreakpoints(convertToAnthropicMessages(messages)),
        thinking: { type: 'enabled', budget_tokens: thinkingBudget ?? 4000 },
    };
    if (tools.length > 0) {
        const lastIdx = tools.length - 1;
        body.tools = tools.map((t, i) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
            ...(i === lastIdx ? { cache_control: { type: 'ephemeral' } } : {}),
        }));
    }
    let response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify(body),
        });
    }
    catch (err) {
        yield { type: 'error', message: `Non-streaming fallback also failed: ${err.message}` };
        return;
    }
    if (!response.ok) {
        const errText = await response.text().catch(() => 'Unknown error');
        yield { type: 'error', message: `Anthropic API ${response.status} (non-streaming) — ${errText.slice(0, 200)}` };
        return;
    }
    const data = await response.json().catch(() => null);
    if (!data) {
        yield { type: 'error', message: 'Non-streaming fallback: invalid JSON response' };
        return;
    }
    // Convert non-streaming response to streaming event sequence
    yield {
        type: 'message_start',
        usage: data.usage ?? null,
    };
    let blockIdx = 0;
    for (const block of data.content ?? []) {
        if (block.type === 'text') {
            yield {
                type: 'content_block_start',
                index: blockIdx,
                content_block: { type: 'text', text: '' },
            };
            yield {
                type: 'content_block_delta',
                index: blockIdx,
                delta: { type: 'text_delta', text: block.text },
            };
        }
        else if (block.type === 'thinking') {
            yield {
                type: 'content_block_start',
                index: blockIdx,
                content_block: { type: 'thinking', thinking: block.thinking },
            };
            yield {
                type: 'content_block_delta',
                index: blockIdx,
                delta: { type: 'thinking_delta', thinking: block.thinking },
            };
        }
        else if (block.type === 'tool_use') {
            yield {
                type: 'content_block_start',
                index: blockIdx,
                content_block: { type: 'tool_use', id: block.id, name: block.name, input: block.input },
            };
        }
        yield { type: 'content_block_stop', index: blockIdx };
        blockIdx++;
    }
    yield {
        type: 'message_delta',
        delta: { stop_reason: data.stop_reason ?? 'end_turn' },
        usage: { output_tokens: data.usage?.output_tokens ?? 0 },
    };
    yield { type: 'message_stop' };
}
// ─── OpenAI-Compatible Streaming ──────────────────────────────────────────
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
// ─── Message Conversion Helpers ───────────────────────────────────────────
function convertToAnthropicMessages(msgs) {
    const out = [];
    for (const m of msgs) {
        const role = (m.role === 'assistant' ? 'assistant' : 'user');
        if (typeof m.content === 'string') {
            out.push({ role, content: m.content });
        }
        else if (Array.isArray(m.content)) {
            out.push({
                role,
                content: m.content.map((c) => {
                    switch (c.type) {
                        case 'text': return { type: 'text', text: String(c.text ?? '') };
                        case 'image': return { type: 'image', source: c.source };
                        case 'thinking':
                            // Preserve thinking blocks for Anthropic API — required for
                            // subsequent turns when extended thinking is enabled.
                            return { type: 'thinking', thinking: String(c.thinking ?? ''), signature: c.signature ?? '' };
                        case 'tool_use':
                            return { type: 'tool_use', id: String(c.id ?? ''), name: String(c.name ?? ''), input: { ...c.input } };
                        case 'tool_result':
                            return {
                                type: 'tool_result',
                                tool_use_id: String(c.tool_use_id ?? ''),
                                content: String(c.content ?? ''),
                                ...(c.is_error ? { is_error: true } : {}),
                            };
                        default:
                            return { type: 'text', text: JSON.stringify(c) };
                    }
                }),
            });
        }
        else {
            out.push({ role, content: String(m.content) });
        }
    }
    return out;
}
// ─── Prompt Caching Helpers (Claude Code pattern) ──────────────────────────
/**
 * Add cache_control breakpoints to the last 2 messages for Anthropic prompt
 * caching. This dramatically reduces input token costs on multi-turn
 * conversations by allowing the API to cache the conversation prefix.
 *
 * Claude Code reference: utils/messages.ts addCacheBreakpoints()
 */
function addCacheBreakpoints(messages) {
    if (messages.length === 0)
        return messages;
    const result = messages.map((m) => ({
        ...m,
        content: Array.isArray(m.content) ? [...m.content] : m.content,
    }));
    // Add cache_control to the LAST content block of each of the last 2 messages
    for (let i = Math.max(0, result.length - 2); i < result.length; i++) {
        const msg = result[i];
        if (Array.isArray(msg.content) && msg.content.length > 0) {
            const lastBlock = msg.content[msg.content.length - 1];
            if (typeof lastBlock === 'object' && lastBlock !== null) {
                lastBlock.cache_control = { type: 'ephemeral' };
            }
        }
        else if (typeof msg.content === 'string' && msg.content.length > 0) {
            // Convert string content to array with cache_control
            msg.content = [
                { type: 'text', text: msg.content, cache_control: { type: 'ephemeral' } },
            ];
        }
    }
    return result;
}
function convertToOpenAIMessages(msgs) {
    const out = [];
    for (const m of msgs) {
        if (m.role === 'user') {
            if (typeof m.content === 'string') {
                out.push({ role: 'user', content: m.content });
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
                            content: String(c.content ?? ''),
                        });
                    }
                    else if (c.type === 'text') {
                        contentBlocks.push({ type: 'text', text: String(c.text ?? '') });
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
                out.push({ role: 'assistant', content: m.content });
                continue;
            }
            if (Array.isArray(m.content)) {
                const textParts = [];
                const thinkingParts = [];
                const toolCalls = [];
                for (const c of m.content) {
                    if (c.type === 'text') {
                        textParts.push(String(c.text ?? ''));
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
                // Pass reasoning_content back to the API (required by DeepSeek thinking mode).
                // This mirrors how Anthropic requires thinking blocks in subsequent requests.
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