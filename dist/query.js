/**
 * query.ts — Core query loop for Cray Code (async generator pattern).
 *
 * Mirrors Claude Code's React pattern: `async function* query()` yields
 * typed QueryEvents that the React/Ink REPL consumes via for-await and
 * dispatches to React state updates.
 *
 * Supports Anthropic, OpenAI, Ollama, OpenRouter, DeepSeek, and custom providers.
 */
import { findTool } from './Tool.js';
import { buildToolPool } from './tools.js';
/**
 * Main query async generator — yields events as the agent loop runs.
 *
 * Usage:
 *   for await (const event of query({ prompt, context })) {
 *     // update React state per event type
 *   }
 */
export async function* query(input) {
    const { prompt, context, systemPrompt, allowedTools, isSubAgent = false, maxTurns = 200, } = input;
    const messages = [];
    const { modelConfig } = context;
    const provider = modelConfig.provider;
    const model = input.model ?? modelConfig.model;
    const apiKey = modelConfig.apiKey;
    if (!apiKey && provider !== 'ollama') {
        yield {
            type: 'error',
            message: 'No API key configured. Run `cray --setup` first.',
        };
        yield {
            type: 'done',
            messages: [],
            totalTurns: 0,
        };
        return;
    }
    let toolPool = isSubAgent && allowedTools
        ? buildToolPool(context.permissionContext).filter((t) => allowedTools.includes(t.name))
        : buildToolPool(context.permissionContext);
    let providerTools = convertToolsToProvider(toolPool, provider);
    const fullSystemPrompt = await buildSystemPrompt(context, systemPrompt, isSubAgent, toolPool);
    const userContent = input.userContent ?? prompt;
    const conversation = (historyToConversation(context.messages || [], userContent));
    let turnCount = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let emptyStreak = 0;
    while (turnCount < maxTurns) {
        // Token budget guard
        if (totalOutputTokens > 100_000) {
            yield { type: 'error', message: `Token budget exceeded (${totalOutputTokens} output tokens). Forcing exit.` };
            yield { type: 'done', messages, totalTurns: turnCount };
            return;
        }
        turnCount++;
        if (context.abortSignal.aborted) {
            yield { type: 'cancelled', message: 'Operation cancelled.' };
            break;
        }
        context.logDebug(`[Turn ${turnCount}] Calling ${provider}/${model}...`);
        yield { type: 'request_start', turn: turnCount, model };
        let response;
        try {
            response = await callLLM({
                provider,
                model,
                apiKey,
                baseUrl: modelConfig.baseUrl,
                systemPrompt: fullSystemPrompt,
                messages: conversation,
                tools: providerTools,
                maxTokens: modelConfig.maxTokens,
                abortSignal: context.abortSignal,
                yieldEvent: (event) => {
                    // Non-streaming mode doesn't get deltas; thinking/text come pre-assembled
                },
            });
        }
        catch (err) {
            yield { type: 'error', message: `LLM call failed: ${err.message}` };
            yield { type: 'done', messages, totalTurns: turnCount };
            return;
        }
        totalInputTokens += response.usage.inputTokens;
        totalOutputTokens += response.usage.outputTokens;
        // Diminishing returns guard
        if (!response.text && !response.toolCalls?.length && !response.thinking) {
            emptyStreak++;
        }
        else {
            emptyStreak = 0;
        }
        if (emptyStreak >= 3) {
            yield { type: 'error', message: `Model stopped producing output. Forcing exit.` };
            yield { type: 'done', messages, totalTurns: turnCount };
            return;
        }
        // No tool calls — final text response
        if (!response.toolCalls || response.toolCalls.length === 0) {
            const finalContent = [];
            if (response.thinking) {
                finalContent.push({ type: 'thinking', thinking: response.thinking, signature: '' });
            }
            if (response.text) {
                finalContent.push({ type: 'text', text: response.text });
            }
            const finalMsg = {
                role: 'assistant',
                id: `msg-${Date.now()}-${turnCount}`,
                timestamp: Date.now(),
                model,
                stopReason: response.stopReason,
                usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
                content: finalContent,
            };
            messages.push(finalMsg);
            yield {
                type: 'turn_end',
                turn: turnCount,
                usage: response.usage,
                totalInputTokens,
                totalOutputTokens,
            };
            yield { type: 'done', messages, totalTurns: turnCount };
            return;
        }
        // Has tool calls — build assistant message and execute tools
        const toolUses = response.toolCalls;
        const assistantContent = [];
        if (response.thinking) {
            assistantContent.push({ type: 'thinking', thinking: response.thinking, signature: '' });
        }
        if (response.text) {
            assistantContent.push({ type: 'text', text: response.text });
        }
        assistantContent.push(...toolUses);
        const assistantMsg = {
            role: 'assistant',
            id: `msg-${Date.now()}-${turnCount}`,
            timestamp: Date.now(),
            model,
            stopReason: 'tool_use',
            usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
            content: assistantContent,
        };
        messages.push(assistantMsg);
        conversation.push({
            role: 'assistant',
            content: [
                ...(response.text ? [{ type: 'text', text: response.text }] : []),
                ...toolUses.map((tc) => ({
                    type: 'tool_use',
                    id: tc.id,
                    name: tc.name,
                    input: tc.input,
                })),
            ],
        });
        // Execute each tool — yield events for UI
        const toolResults = [];
        const injectedMessages = [];
        for (const toolUse of toolUses) {
            context.logDebug(`  Executing: ${toolUse.name}`);
            yield {
                type: 'tool_start',
                toolId: toolUse.id,
                toolName: toolUse.name,
                input: toolUse.input,
                turn: turnCount,
            };
            const tool = findTool(toolPool, toolUse.name);
            if (!tool) {
                const errContent = `Tool "${toolUse.name}" not found. Available: ${toolPool.map((t) => t.name).join(', ')}`;
                yield {
                    type: 'tool_end',
                    toolId: toolUse.id,
                    toolName: toolUse.name,
                    result: errContent,
                    isError: true,
                    turn: turnCount,
                };
                toolResults.push({ toolUseId: toolUse.id, content: errContent, isError: true });
                continue;
            }
            try {
                const result = await tool.call(toolUse.input, context);
                const content = result.content ?? JSON.stringify(result.data);
                yield {
                    type: 'tool_end',
                    toolId: toolUse.id,
                    toolName: toolUse.name,
                    result: content,
                    isError: result.isError ?? false,
                    newMessages: result.newMessages,
                    contextModifier: result.contextModifier,
                    turn: turnCount,
                };
                toolResults.push({
                    toolUseId: toolUse.id,
                    content,
                    isError: result.isError ?? false,
                });
                // Process newMessages from skill/agent tools
                if (result.newMessages && result.newMessages.length > 0) {
                    for (const msg of result.newMessages) {
                        if (msg.role === 'user') {
                            injectedMessages.push({
                                role: 'user',
                                content: typeof msg.content === 'string'
                                    ? msg.content
                                    : msg.content.map((c) => {
                                        if (c.type === 'text')
                                            return { type: 'text', text: c.text };
                                        return { type: 'text', text: JSON.stringify(c) };
                                    }),
                            });
                        }
                    }
                }
                // Apply contextModifier for subsequent turns
                if (result.contextModifier) {
                    const modified = result.contextModifier(context);
                    if (modified.permissionContext !== context.permissionContext) {
                        Object.assign(context.permissionContext, modified.permissionContext);
                        const newPool = buildToolPool(modified.permissionContext);
                        toolPool.length = 0;
                        toolPool.push(...newPool);
                        providerTools.length = 0;
                        providerTools.push(...convertToolsToProvider(toolPool, provider));
                    }
                    if (modified.modelConfig !== context.modelConfig) {
                        Object.assign(context.modelConfig, modified.modelConfig);
                    }
                }
            }
            catch (err) {
                yield {
                    type: 'tool_end',
                    toolId: toolUse.id,
                    toolName: toolUse.name,
                    result: `Error: ${err.message}`,
                    isError: true,
                    turn: turnCount,
                };
                toolResults.push({
                    toolUseId: toolUse.id,
                    content: `Error: ${err.message}`,
                    isError: true,
                });
            }
        }
        // Feed tool results back as a user message
        conversation.push({
            role: 'user',
            content: toolResults.map((tr) => ({
                type: 'tool_result',
                tool_use_id: tr.toolUseId,
                content: tr.content,
                is_error: tr.isError,
            })),
        });
        // Also add tool result user messages to messages[] so historyToConversation
        // has the full tool_use→tool_result chain
        messages.push({
            role: 'user',
            id: `tr-${Date.now()}-${turnCount}`,
            timestamp: Date.now(),
            content: toolResults.map((tr) => ({
                type: 'tool_result',
                tool_use_id: tr.toolUseId,
                content: tr.content,
                is_error: tr.isError,
            })),
        });
        // Inject skill/agent newMessages as additional user messages
        for (const im of injectedMessages) {
            conversation.push(im);
        }
        yield {
            type: 'turn_end',
            turn: turnCount,
            usage: response.usage,
            totalInputTokens,
            totalOutputTokens,
        };
    }
    // Max turns exceeded
    yield { type: 'done', messages, totalTurns: turnCount };
}
async function callLLM(input) {
    const { provider } = input;
    switch (provider) {
        case 'anthropic':
            return callAnthropic(input);
        case 'ollama':
            return callOpenAICompatible({ ...input, baseUrl: input.baseUrl || 'http://localhost:11434/v1' });
        case 'openai':
            return callOpenAICompatible({ ...input, baseUrl: input.baseUrl || 'https://api.openai.com/v1' });
        case 'openrouter':
            return callOpenAICompatible({ ...input, baseUrl: input.baseUrl || 'https://openrouter.ai/api/v1' });
        case 'deepseek':
            return callOpenAICompatible({ ...input, baseUrl: input.baseUrl || 'https://api.deepseek.com/v1' });
        case 'custom':
            return callOpenAICompatible(input);
        default:
            return callOpenAICompatible(input);
    }
}
// ─── Anthropic API ─────────────────────────────────────────────────────
async function callAnthropic(input) {
    const { model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal } = input;
    const url = 'https://api.anthropic.com/v1/messages';
    const anthropicMessages = convertToAnthropicMessages(messages);
    const body = {
        model,
        max_tokens: maxTokens || 8192,
        system: systemPrompt,
        messages: anthropicMessages,
    };
    body.thinking = { type: 'enabled', budget_tokens: 4000 };
    if (tools.length > 0) {
        body.tools = tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
        }));
    }
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: abortSignal,
    });
    if (!response.ok) {
        const err = await response.text();
        throw new Error(`Anthropic API error ${response.status}: ${err.slice(0, 300)}`);
    }
    const data = await response.json();
    const textParts = [];
    const thinkingParts = [];
    const toolCalls = [];
    for (const block of data.content) {
        if (block.type === 'text') {
            textParts.push(block.text);
        }
        else if (block.type === 'thinking') {
            thinkingParts.push(block.thinking);
        }
        else if (block.type === 'redacted_thinking') {
            thinkingParts.push('[redacted]');
        }
        else if (block.type === 'tool_use') {
            toolCalls.push({
                type: 'tool_use',
                id: block.id,
                name: block.name,
                input: block.input,
            });
        }
    }
    return {
        text: textParts.join('') || null,
        thinking: thinkingParts.length > 0 ? thinkingParts.join('\n') : null,
        toolCalls: toolCalls.length > 0 ? toolCalls : null,
        usage: {
            inputTokens: data.usage?.input_tokens ?? 0,
            outputTokens: data.usage?.output_tokens ?? 0,
        },
        stopReason: data.stop_reason ?? 'end_turn',
    };
}
// ─── OpenAI-Compatible API ──────────────────────────────────────────────
async function callOpenAICompatible(input) {
    const { model, apiKey, baseUrl, systemPrompt, messages, tools, maxTokens, abortSignal } = input;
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
    };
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
        const err = await response.text();
        throw new Error(`API error ${response.status}: ${err.slice(0, 300)}`);
    }
    const data = await response.json();
    const choice = data.choices?.[0];
    const msg = choice?.message;
    if (!msg) {
        throw new Error(`No message in response: ${JSON.stringify(data).slice(0, 300)}`);
    }
    const thinking = msg.reasoning_content || msg.reasoning || null;
    const toolCalls = [];
    if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
            let inp = {};
            if (tc.function?.arguments) {
                try {
                    inp = typeof tc.function.arguments === 'string'
                        ? JSON.parse(tc.function.arguments)
                        : tc.function.arguments;
                }
                catch {
                    inp = { raw: tc.function.arguments };
                }
            }
            toolCalls.push({
                type: 'tool_use',
                id: tc.id || `call-${Date.now()}-${toolCalls.length}`,
                name: tc.function?.name ?? 'unknown',
                input: inp,
            });
        }
    }
    return {
        text: msg.content || null,
        thinking,
        toolCalls: toolCalls.length > 0 ? toolCalls : null,
        usage: {
            inputTokens: data.usage?.prompt_tokens ?? 0,
            outputTokens: data.usage?.completion_tokens ?? 0,
        },
        stopReason: choice.finish_reason === 'tool_calls' ? 'tool_use' : choice.finish_reason ?? 'stop',
    };
}
function convertToAnthropicMessages(crayMessages) {
    const out = [];
    for (const m of crayMessages) {
        if (m.role === 'user') {
            if (typeof m.content === 'string') {
                out.push({ role: 'user', content: m.content });
            }
            else if (Array.isArray(m.content)) {
                out.push({
                    role: 'user',
                    content: m.content.map((c) => convertAnthropicBlock(c)),
                });
            }
            else {
                out.push({ role: 'user', content: String(m.content) });
            }
        }
        else if (m.role === 'assistant') {
            if (typeof m.content === 'string') {
                out.push({ role: 'assistant', content: m.content });
            }
            else if (Array.isArray(m.content)) {
                out.push({
                    role: 'assistant',
                    content: m.content.map((c) => convertAnthropicBlock(c)),
                });
            }
            else {
                out.push({ role: 'assistant', content: String(m.content) });
            }
        }
    }
    return out;
}
function convertAnthropicBlock(c) {
    switch (c.type) {
        case 'text':
            return { type: 'text', text: String(c.text ?? '') };
        case 'tool_use':
            return {
                type: 'tool_use',
                id: String(c.id ?? ''),
                name: String(c.name ?? ''),
                input: (c.input && typeof c.input === 'object') ? { ...c.input } : {},
            };
        case 'tool_result':
            return {
                type: 'tool_result',
                tool_use_id: String(c.tool_use_id ?? ''),
                content: String(c.content ?? ''),
                ...(c.is_error ? { is_error: true } : {}),
            };
        case 'image':
            return {
                type: 'image',
                source: c.source ? { ...c.source } : { type: 'base64', media_type: 'image/png', data: '' },
            };
        default:
            return { type: 'text', text: JSON.stringify(c) };
    }
}
function convertToOpenAIMessages(crayMessages) {
    const out = [];
    for (const m of crayMessages) {
        if (m.role === 'user') {
            if (typeof m.content === 'string') {
                out.push({ role: 'user', content: m.content });
            }
            else if (Array.isArray(m.content)) {
                const toolResultBlocks = [];
                const otherBlocks = [];
                for (const c of m.content) {
                    if (c.type === 'tool_result') {
                        toolResultBlocks.push({
                            role: 'tool',
                            tool_call_id: String(c.tool_use_id ?? ''),
                            content: String(c.content ?? ''),
                        });
                    }
                    else if (c.type === 'text') {
                        otherBlocks.push({ type: 'text', text: String(c.text ?? '') });
                    }
                    else if (c.type === 'image') {
                        otherBlocks.push({
                            type: 'image_url',
                            image_url: {
                                url: c.source?.data
                                    ? `data:${c.source.media_type};base64,${c.source.data}`
                                    : '',
                            },
                        });
                    }
                }
                if (toolResultBlocks.length > 0)
                    out.push(...toolResultBlocks);
                if (otherBlocks.length > 0)
                    out.push({ role: 'user', content: otherBlocks });
            }
        }
        else if (m.role === 'assistant') {
            if (typeof m.content === 'string') {
                out.push({ role: 'assistant', content: m.content });
            }
            else if (Array.isArray(m.content)) {
                const textParts = [];
                const toolCalls = [];
                for (const c of m.content) {
                    if (c.type === 'text') {
                        textParts.push(String(c.text ?? ''));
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
                const assistantContent = {};
                if (textParts.length > 0)
                    assistantContent.content = textParts.join('');
                if (toolCalls.length > 0)
                    assistantContent.tool_calls = toolCalls;
                if (Object.keys(assistantContent).length > 0) {
                    out.push({ role: 'assistant', ...assistantContent });
                }
            }
        }
    }
    return out;
}
// ─── Tool Conversion ────────────────────────────────────────────────────
function convertToolsToProvider(toolPool, _provider) {
    return toolPool.map((t) => ({
        name: t.name,
        description: t.searchHint ?? t.name,
        input_schema: (t.inputJSONSchema ?? {
            type: 'object',
            properties: {},
            additionalProperties: true,
        }),
    }));
}
// ─── History → Conversation Builder (context continuity) ─────────────
function historyToConversation(history, newPrompt) {
    const conversation = [];
    const seenToolUseIds = new Set();
    for (const msg of history) {
        if (msg.role === 'user') {
            if (typeof msg.content === 'string') {
                conversation.push({ role: 'user', content: msg.content });
            }
            else if (Array.isArray(msg.content)) {
                const blocks = msg.content.filter((b) => b.type === 'text' || b.type === 'tool_result' || b.type === 'image');
                // Filter orphaned tool_result blocks after context compaction
                const filtered = blocks.filter((b) => {
                    if (b.type !== 'tool_result')
                        return true;
                    if (seenToolUseIds.has(b.tool_use_id)) {
                        seenToolUseIds.delete(b.tool_use_id);
                        return true;
                    }
                    return false;
                });
                if (filtered.length > 0)
                    conversation.push({ role: 'user', content: filtered });
            }
        }
        else if (msg.role === 'assistant') {
            const blocks = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content) }];
            const apiBlocks = [];
            for (const block of blocks) {
                if (block.type === 'text')
                    apiBlocks.push({ type: 'text', text: block.text });
                else if (block.type === 'tool_use') {
                    seenToolUseIds.add(block.id);
                    apiBlocks.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
                }
            }
            if (apiBlocks.length > 0)
                conversation.push({ role: 'assistant', content: apiBlocks });
        }
    }
    conversation.push({ role: 'user', content: newPrompt });
    return conversation;
}
// ─── System Prompt Builder ──────────────────────────────────────────────
export async function buildSystemPrompt(context, customSystemPrompt, isSubAgent, toolPool) {
    const parts = [];
    if (isSubAgent) {
        parts.push('You are a Cray Code sub-agent. Complete your task efficiently and return results.');
        if (customSystemPrompt)
            parts.push(customSystemPrompt);
        return parts.join('\n');
    }
    // When no override is given, use the full context prompt from context.ts
    // (which includes model identity, git info, project structure, skills, etc.)
    if (!customSystemPrompt && context.systemPromptParts?.length) {
        parts.push(context.systemPromptParts.join('\n'));
    }
    else {
        parts.push(`You are Cray Code, an AI coding assistant powered by model "${context.modelConfig.model}" from provider "${context.modelConfig.provider}". When asked "what model are you" or "which model do you use", ALWAYS answer directly with the exact model name: "${context.modelConfig.model}".`);
        parts.push(`Working directory: ${context.cwd}`);
        parts.push(`Date: ${new Date().toISOString().split('T')[0]}`);
        parts.push(`Provider: ${context.modelConfig.provider}`);
        parts.push(`You are powered by the model ${context.modelConfig.model}.`);
        parts.push(`Permission mode: ${context.permissionContext.mode}`);
        if (customSystemPrompt) {
            parts.push(customSystemPrompt);
        }
        parts.push("Use tools when needed. Be concise. Respond in the user's language.");
    }
    // Append tool-specific prompts (e.g. TodoWrite usage instructions)
    // These teach the model WHEN and HOW to use specific tools effectively
    if (toolPool && toolPool.length > 0) {
        const toolPromptParts = await collectToolPrompts(toolPool);
        if (toolPromptParts.length > 0) {
            parts.push('');
            parts.push('─── Tool Usage Guidelines ───');
            for (const tp of toolPromptParts) {
                parts.push(tp);
            }
        }
    }
    return parts.join('\n');
}
/**
 * Collect prompt() output from tools that define one.
 * This injects tool-specific usage guidance into the system prompt.
 */
async function collectToolPrompts(toolPool) {
    const prompts = [];
    for (const tool of toolPool) {
        if (tool.prompt) {
            try {
                const p = await tool.prompt();
                if (p && p.trim()) {
                    prompts.push(p);
                }
            }
            catch {
                // Skip tools whose prompt() fails
            }
        }
    }
    return prompts;
}
//# sourceMappingURL=query.js.map