/**
 * queryStream.ts — Streaming query engine with long-task support.
 *
 * Architecture inspired by Claude Code's query loop:
 * - Auto-compaction before API calls when conversation is too large
 * - Tool result budget management to cap oversized results
 * - Retry on transient API errors (429, 503)
 * - Unlimited turns for long tasks (beyond maxTurns if model keeps tool-calling)
 *
 * Usage:
 *   for await (const event of queryStream(input, callbacks)) {
 *     // update React state per event type
 *   }
 */
import { findTool } from './Tool.js';
import { buildToolPool } from './tools.js';
import { hasPermissionsToUseTool } from './services/permissions.js';
// ─── Constants ─────────────────────────────────────────────────────
/** Rough estimate: 1 token ≈ 4 characters */
const TOKEN_EST_CHARS = 4;
/** Auto-compact when estimated tokens exceed this threshold */
const AUTO_COMPACT_THRESHOLD = 36_000;
/** Max chars per tool result before truncation */
const MAX_TOOL_RESULT_CHARS = 8_000;
/** Max retries for transient API errors (429, 503) */
const MAX_API_RETRIES = 3;
/** Default max turns when not specified */
const DEFAULT_MAX_TURNS = 200;
/** Hard cap on total output tokens before forced exit */
const MAX_TOTAL_OUTPUT_TOKENS = 100_000;
/** Consecutive empty-response turns before forced exit (diminishing returns) */
const MAX_LOW_OUTPUT_TURNS = 3;
/** Work tools that indicate actual modifications requiring verification */
const WORK_TOOLS = new Set(['write', 'edit', 'bash', 'shell', 'exec', 'agent', 'task']);
/** Max tool-calling turns during verification phase before force-exit */
const MAX_VERIFICATION_TURNS = 3;
// ─── Helpers ───────────────────────────────────────────────────────
/** Estimate token count from a conversation array */
function estimateConvTokens(conv) {
    let chars = 0;
    for (const m of conv) {
        if (typeof m.content === 'string')
            chars += m.content.length;
        else if (Array.isArray(m.content)) {
            for (const b of m.content) {
                if (typeof b === 'string')
                    chars += b.length;
                else if (b.content)
                    chars += String(b.content).length;
                else if (b.text)
                    chars += b.text.length;
                else
                    chars += JSON.stringify(b).length;
            }
        }
    }
    return Math.round(chars / TOKEN_EST_CHARS);
}
/** Estimate token count from results array */
function estimateResultTokens(results) {
    return Math.round(results.reduce((s, r) => s + r.content.length, 0) / TOKEN_EST_CHARS);
}
/** Truncate a single tool result string */
function truncateResult(content, maxChars = MAX_TOOL_RESULT_CHARS) {
    if (content.length <= maxChars)
        return content;
    return content.slice(0, maxChars) + `\n... [${content.length - maxChars} more chars truncated]`;
}
/** Build a compact summary from early conversation turns */
function buildCompactSummary(conv, keepIdx) {
    const early = conv.slice(0, keepIdx);
    const lines = [
        '[CONTEXT COMPACTED] Earlier conversation summarized below.',
        'Do NOT re-execute tools or revisit decisions already made. Focus on the ongoing task.',
        '',
    ];
    for (const m of early) {
        const text = typeof m.content === 'string'
            ? m.content.slice(0, 150)
            : Array.isArray(m.content)
                ? m.content.map((b) => b.text ?? b.content ?? '').join(' ').slice(0, 150)
                : '';
        if (text.trim()) {
            lines.push(`  ${m.role === 'user' ? 'User' : 'Assistant'}: ${text}`);
        }
    }
    return lines.join('\n');
}
// ─── Main query loop ───────────────────────────────────────────────
export async function* queryStream(input, cb) {
    const startTime = Date.now();
    const { prompt, context, systemPrompt, allowedTools, isSubAgent = false } = input;
    const messages = [];
    const { modelConfig } = context;
    const provider = modelConfig.provider;
    const model = input.model ?? modelConfig.model;
    const apiKey = modelConfig.apiKey;
    /** Yield a done event with elapsed time pre-populated */
    function doneEvent(turns = 0) {
        return { type: 'done', messages, totalTurns: turns, elapsedMs: Date.now() - startTime };
    }
    if (!apiKey && provider !== 'ollama') {
        yield { type: 'error', message: 'No API key configured. Run `cray --setup` first.' };
        yield doneEvent(0);
        return;
    }
    const fullSystemPrompt = buildSP(context, systemPrompt, isSubAgent);
    let toolPool = isSubAgent && allowedTools
        ? buildToolPool(context.permissionContext).filter((t) => allowedTools.includes(t.name))
        : buildToolPool(context.permissionContext);
    let providerTools = convTools(toolPool);
    // Build conversation from full message history
    const userContent = input.userContent ?? prompt;
    const conversation = historyToConversation(context.messages || [], userContent);
    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS;
    let totalIn = 0, totalOut = 0, tc = 0, allowAll = false, workToolsUsed = false, verified = false;
    let verifyTurns = 0; // tool-calling rounds during verification (prevent infinite loop)
    let compacted = false;
    let prevPlanMode = false; // track plan mode transitions
    let lowOutputStreak = 0; // consecutive turns with tiny output (diminishing returns)
    let thinkingStartMs = 0; // wall-clock time when thinking started (for accurate elapsed)
    /**
     * Apply plan mode restrictions and inject directive on activation.
     * Called before each API invoke to react to contextModifier-driven planMode changes.
     */
    function enforcePlanMode() {
        const wasPlanMode = prevPlanMode;
        prevPlanMode = context.planMode ?? false;
        if (context.planMode) {
            const allowList = new Set(['read', 'glob', 'grep', 'web_fetch', 'web_search', 'ask_user', 'todo_write']);
            providerTools = providerTools.filter(t => allowList.has(t.name));
            if (!wasPlanMode) {
                conversation.push({
                    role: 'user',
                    content: [
                        '─── PLAN MODE ACTIVE ───',
                        'You are in PLAN MODE. Follow these rules:',
                        '  1. DO NOT write files, edit code, run shell commands, or spawn agents',
                        '  2. ONLY use: read, glob, grep, web_search, web_fetch, ask_user, todo_write',
                        '  3. Explore, understand the problem, design the architecture',
                        '  4. Break down the implementation into clear steps',
                        '  5. Use ExitPlanMode to present the plan for approval',
                        '',
                        'Plan mode is for DESIGN only. Do not implement anything.',
                    ].join('\n'),
                });
            }
        }
    }
    enforcePlanMode(); // apply initial plan mode if set
    while (true) {
        // ── Turn limit check ────────────────────────────────────────
        if (tc >= maxTurns) {
            yield { type: 'error', message: `Max turns (${maxTurns}) reached. Task incomplete. Consider breaking it into smaller steps.` };
            yield doneEvent(tc);
            return;
        }
        // ── Token budget guard ───────────────────────────────────────
        if (totalOut > MAX_TOTAL_OUTPUT_TOKENS) {
            yield { type: 'error', message: `Token budget exceeded (${totalOut} output tokens). Forcing exit.` };
            yield doneEvent(tc);
            return;
        }
        // ── Abort check ─────────────────────────────────────────────
        if (context.abortSignal.aborted) {
            yield { type: 'cancelled', message: 'Cancelled by user.' };
            break;
        }
        // ── Auto-compaction check before API call (Claude Code pattern) ──
        const estTokens = estimateConvTokens(conversation);
        if (!compacted && estTokens > AUTO_COMPACT_THRESHOLD && conversation.length > 16) {
            const keepIdx = Math.max(conversation.length - 8, 4);
            const compactMsg = buildCompactSummary(conversation, keepIdx);
            conversation.splice(0, keepIdx, {
                role: 'user',
                content: compactMsg,
            });
            compacted = true;
            const saved = estTokens - estimateConvTokens(conversation);
            yield { type: 'compact_done', savedTokens: saved };
            context.logDebug(`[Compact] saved ~${saved} tokens, conversation now ${conversation.length} messages`);
        }
        // ── Unbounded turns for long tasks ──────────────────────────
        tc++;
        context.logDebug(`[Turn ${tc}] ${provider}/${model}`);
        yield { type: 'request_start', turn: tc, model };
        // Re-apply plan mode restrictions per turn (plan mode can change via contextModifier)
        enforcePlanMode();
        // Track thinking wall-clock start for accurate elapsed display
        thinkingStartMs = Date.now();
        // ── Call API with retry ─────────────────────────────────────
        let resp = null;
        for (let retry = 0; retry <= MAX_API_RETRIES; retry++) {
            try {
                resp = await callLLMStreaming({
                    provider, model, apiKey,
                    baseUrl: modelConfig.baseUrl,
                    systemPrompt: fullSystemPrompt,
                    messages: conversation,
                    tools: providerTools,
                    maxTokens: modelConfig.maxTokens,
                    abortSignal: context.abortSignal,
                    cb, turnNumber: tc,
                });
                break; // success
            }
            catch (err) {
                if (err.name === 'AbortError') {
                    yield { type: 'cancelled', message: 'Cancelled by user.' };
                    yield doneEvent(tc);
                    return;
                }
                // Transient errors: 429 (rate limit), 503 (unavailable)
                const isTransient = err.message?.includes('429') || err.message?.includes('503') || err.message?.includes('502');
                if (isTransient && retry < MAX_API_RETRIES) {
                    const wait = (retry + 1) * 2_000;
                    context.logDebug(`[Retry ${retry + 1}/${MAX_API_RETRIES}] waiting ${wait}ms...`);
                    yield { type: 'retry', message: `API ${err.message}, retrying (${retry + 1}/${MAX_API_RETRIES})...`, waitMs: wait };
                    await new Promise(r => setTimeout(r, wait));
                    continue;
                }
                yield { type: 'error', message: `LLM call failed: ${err.message}` };
                yield doneEvent(tc);
                return;
            }
        }
        if (!resp) {
            yield doneEvent(tc);
            return;
        }
        totalIn += resp.usage.inputTokens;
        totalOut += resp.usage.outputTokens;
        // ── Diminishing returns check ─────────────────────────────
        // Only trigger when the model outputs NEITHER text NOR tool calls for several turns
        if (!resp.text && !resp.toolCalls?.length && !resp.thinking) {
            lowOutputStreak++;
        }
        else {
            lowOutputStreak = 0; // reset — still responding
        }
        if (lowOutputStreak >= MAX_LOW_OUTPUT_TURNS) {
            yield { type: 'error', message: `Model stopped producing output (${MAX_LOW_OUTPUT_TURNS} consecutive empty turns). Forcing exit.` };
            yield doneEvent(tc);
            return;
        }
        if (resp.thinking) {
            // Track actual thinking elapsed time from start of turn to the time
            // thinking_done is yielded (this is a rough wall-clock estimate, but
            // far more useful than hardcoding 0 which shows "Thinking 0.0s").
            const thinkingElapsed = thinkingStartMs > 0 ? (Date.now() - thinkingStartMs) / 1000 : 0;
            yield { type: 'thinking_done', fullText: resp.thinking, elapsed: thinkingElapsed, turn: tc };
        }
        // ── No tool calls → text response ────────────────────
        if (!resp.toolCalls || resp.toolCalls.length === 0) {
            // Push assistant's text to conversation for subsequent turns (verification)
            conversation.push({
                role: 'assistant',
                content: [
                    ...(resp.thinking ? [{ type: 'thinking', thinking: resp.thinking }] : []),
                    ...(resp.text ? [{ type: 'text', text: resp.text }] : []),
                ],
            });
            // ── Verification phase ──
            // If work tools were used AND verification hasn't run yet, inject a
            // verification turn asking the model to confirm correctness before done.
            if (workToolsUsed && !verified) {
                verified = true;
                const verifyMsg = [
                    '(Verification step)',
                    'You just made changes. Verify your work using tools before concluding:',
                    '  - Re-read changed files to confirm edits are correct',
                    '  - Run terminal commands to check imports (e.g. python -c "import pygame")',
                    '',
                    'IMPORTANT: Do NOT run GUI apps, games, or anything that opens a window.',
                    'Only run terminal-based checks like python -c imports and file reads.',
                    '',
                    'IMPORTANT: After verification, CLEAN UP any temporary test files you created',
                    'during this step (e.g., check_*.py, test_*.py, verify_*.py). Delete them using',
                    'rm/remove commands. Do NOT leave test artifacts on disk.',
                    '',
                    'If issues found, fix them immediately. Then confirm and present the result.',
                ].join('\n');
                conversation.push({ role: 'user', content: verifyMsg });
                messages.push({
                    role: 'user', id: `verify-${Date.now()}`, timestamp: Date.now(),
                    content: [{ type: 'text', text: verifyMsg }],
                });
                yield { type: 'verification', phase: 'start' };
                continue; // Let the model verify
            }
            // Actually done — build and yield final result
            if (verified) {
                yield { type: 'verification', phase: 'done' };
            }
            const cont = [];
            if (resp.thinking)
                cont.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
            if (resp.text)
                cont.push({ type: 'text', text: resp.text });
            messages.push({
                role: 'assistant', id: `msg-${Date.now()}-${tc}`, timestamp: Date.now(),
                model, stopReason: resp.stopReason,
                usage: { inputTokens: totalIn, outputTokens: totalOut },
                content: cont,
            });
            yield { type: 'turn_end', turn: tc, usage: resp.usage, totalInputTokens: totalIn, totalOutputTokens: totalOut };
            yield doneEvent(tc);
            return;
        }
        // ── Tool calls detected ─────────────────────────────────────
        // Increment verifyTurns BEFORE the guard so the cap is exact (not +1).
        if (verified)
            verifyTurns++;
        if (verified && verifyTurns > MAX_VERIFICATION_TURNS) {
            // Force-exit: take just the text, skip further tool execution
            const finalText = resp.text || '(Verification completed. Changes are in place.)';
            const finalCont = [];
            if (resp.thinking)
                finalCont.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
            finalCont.push({ type: 'text', text: finalText });
            messages.push({
                role: 'assistant', id: `msg-${Date.now()}-${tc}`, timestamp: Date.now(),
                model, stopReason: 'end_turn',
                usage: { inputTokens: totalIn, outputTokens: totalOut },
                content: finalCont,
            });
            yield { type: 'turn_end', turn: tc, usage: resp.usage, totalInputTokens: totalIn, totalOutputTokens: totalOut };
            yield { type: 'verification', phase: 'done' };
            yield doneEvent(tc);
            return;
        }
        // ── Build assistant message with tool calls ──
        const aCont = [];
        if (resp.thinking)
            aCont.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
        if (resp.text)
            aCont.push({ type: 'text', text: resp.text });
        aCont.push(...resp.toolCalls);
        messages.push({
            role: 'assistant', id: `msg-${Date.now()}-${tc}`, timestamp: Date.now(),
            model, stopReason: 'tool_use',
            usage: { inputTokens: totalIn, outputTokens: totalOut },
            content: aCont,
        });
        conversation.push({
            role: 'assistant',
            content: [
                ...(resp.text ? [{ type: 'text', text: resp.text }] : []),
                ...resp.toolCalls.map(t => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input })),
            ],
        });
        // ── Execute tools ───────────────────────────────────────────
        const results = [];
        for (const tu of resp.toolCalls) {
            if (context.abortSignal.aborted) {
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: 'Cancelled.', isError: true, turn: tc };
                results.push({ toolUseId: tu.id, content: 'Cancelled.', isError: true });
                continue;
            }
            yield { type: 'tool_start', toolId: tu.id, toolName: tu.name, input: tu.input, turn: tc };
            // Track work tools for verification
            if (WORK_TOOLS.has(tu.name))
                workToolsUsed = true;
            const tool = findTool(toolPool, tu.name);
            if (!tool) {
                const m = `Tool "${tu.name}" not found.`;
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: tc };
                results.push({ toolUseId: tu.id, content: m, isError: true });
                continue;
            }
            // Permission check
            const pr = await hasPermissionsToUseTool(tool, tu.input, context.permissionContext);
            if (pr.behavior === 'deny') {
                const m = pr.message || 'Denied.';
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: tc };
                results.push({ toolUseId: tu.id, content: m, isError: true });
                continue;
            }
            if (pr.behavior === 'ask') {
                if (allowAll) { /* pass */ }
                else {
                    const ans = await resolvePermission(tu.name, pr.message || `Allow ${tu.name}?`);
                    if (ans === 'deny') {
                        const m = 'User denied.';
                        yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: tc };
                        results.push({ toolUseId: tu.id, content: m, isError: true });
                        continue;
                    }
                    if (ans === 'allowAll')
                        allowAll = true;
                }
            }
            // Execute tool with result truncation (tool result budget)
            try {
                const tCtx = { ...context, abortSignal: context.abortSignal, writeProgress(_d) { } };
                const r = await tool.call(tu.input, tCtx);
                const c = truncateResult(r.content ?? JSON.stringify(r.data));
                yield {
                    type: 'tool_end', toolId: tu.id, toolName: tu.name, result: c,
                    isError: r.isError ?? false, newMessages: r.newMessages,
                    contextModifier: r.contextModifier, turn: tc,
                };
                results.push({ toolUseId: tu.id, content: c, isError: r.isError ?? false });
                // Process newMessages
                if (r.newMessages?.length) {
                    for (const msg of r.newMessages) {
                        if (msg.role === 'user') {
                            conversation.push({
                                role: 'user',
                                content: typeof msg.content === 'string'
                                    ? msg.content
                                    : msg.content.map((bl) => {
                                        if (bl.type === 'text')
                                            return { type: 'text', text: bl.text };
                                        return { type: 'text', text: JSON.stringify(bl) };
                                    }),
                            });
                        }
                    }
                }
                // Apply contextModifier
                if (r.contextModifier) {
                    const modified = r.contextModifier(context);
                    Object.assign(context.permissionContext, modified.permissionContext);
                    if (modified.permissionContext !== context.permissionContext) {
                        toolPool = buildToolPool(modified.permissionContext);
                        providerTools = convTools(toolPool);
                    }
                    if (modified.modelConfig !== context.modelConfig) {
                        Object.assign(context.modelConfig, modified.modelConfig);
                    }
                    if (modified.planMode !== undefined) {
                        context.planMode = modified.planMode;
                    }
                }
            }
            catch (err) {
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: `Error: ${err.message}`, isError: true, turn: tc };
                results.push({ toolUseId: tu.id, content: `Error: ${err.message}`, isError: true });
            }
        }
        // ── Feed results to conversation ────────────────────────────
        conversation.push({
            role: 'user',
            content: results.map(r => ({
                type: 'tool_result',
                tool_use_id: r.toolUseId,
                content: r.content,
                is_error: r.isError,
            })),
        });
        // Also add tool results as user messages to the local messages array
        // so they appear in the 'done' event and participate in context persistence.
        // The API requires tool_result messages to follow assistant messages with tool_use blocks.
        messages.push({
            role: 'user',
            id: `tr-${Date.now()}-${tc}`,
            timestamp: Date.now(),
            content: results.map((r) => ({
                type: 'tool_result',
                tool_use_id: r.toolUseId,
                content: r.content,
                is_error: r.isError,
            })),
        });
        yield {
            type: 'turn_end',
            turn: tc,
            usage: { inputTokens: totalIn, outputTokens: totalOut },
            totalInputTokens: totalIn,
            totalOutputTokens: totalOut,
        };
    }
    yield doneEvent(tc);
}
// ─── Permission resolution — bridged from the REPL's askState ─────────
let permissionResolver = null;
export function setPermissionResolver(fn) {
    permissionResolver = fn;
}
async function resolvePermission(toolName, message) {
    if (permissionResolver) {
        return permissionResolver(toolName, message);
    }
    return 'allow'; // Default: allow if no resolver is set (headless mode)
}
async function callLLMStreaming(i) {
    switch (i.provider) {
        case 'anthropic': return callA(i);
        case 'ollama': return callO({ ...i, baseUrl: i.baseUrl || 'http://localhost:11434/v1' });
        case 'openai': return callO({ ...i, baseUrl: i.baseUrl || 'https://api.openai.com/v1' });
        case 'openrouter': return callO({ ...i, baseUrl: i.baseUrl || 'https://openrouter.ai/api/v1' });
        case 'deepseek': return callO({ ...i, baseUrl: i.baseUrl || 'https://api.deepseek.com/v1' });
        default: return callO(i);
    }
}
// ─── Anthropic streaming ────────────────────────────────────────────────
async function callA(i) {
    const { model, apiKey, systemPrompt, messages, tools, maxTokens, abortSignal, cb, turnNumber } = i;
    const body = {
        model,
        max_tokens: maxTokens || 8192,
        stream: true,
        system: systemPrompt,
        messages: convAnt(messages),
        thinking: { type: 'enabled', budget_tokens: 4000 },
    };
    if (tools.length) {
        body.tools = tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.input_schema,
        }));
    }
    const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: abortSignal,
    });
    if (!res.ok)
        throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const reader = res.body?.getReader();
    if (!reader)
        throw new Error('No stream');
    const d = new TextDecoder();
    const tp = [], hp = [], tcs = [];
    const tbuf = new Map();
    let it = 0, ot = 0, sr = 'end_turn', b = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        b += d.decode(value, { stream: true });
        const ls = b.split('\n');
        b = ls.pop() || '';
        for (const l of ls) {
            if (!l.startsWith('data: '))
                continue;
            const js = l.slice(6).trim();
            if (!js || js === '[DONE]')
                continue;
            let e;
            try {
                e = JSON.parse(js);
            }
            catch {
                continue;
            }
            switch (e.type) {
                case 'message_start':
                    it = e.message?.usage?.input_tokens ?? 0;
                    break;
                case 'content_block_start':
                    if (e.content_block?.type === 'tool_use') {
                        tbuf.set(e.content_block.id, { name: e.content_block.name, input: '' });
                    }
                    break;
                case 'content_block_delta':
                    if (e.delta?.type === 'text_delta') {
                        tp.push(e.delta.text);
                        cb.onText(e.delta.text, turnNumber);
                    }
                    else if (e.delta?.type === 'thinking_delta') {
                        hp.push(e.delta.thinking);
                        cb.onThinking(e.delta.thinking, turnNumber);
                    }
                    else if (e.delta?.type === 'input_json_delta') {
                        const bb = tbuf.get(e.index);
                        if (bb)
                            bb.input += e.delta.partial_json;
                    }
                    break;
                case 'content_block_stop': {
                    const bb = tbuf.get(e.index);
                    if (bb) {
                        try {
                            tcs.push({ type: 'tool_use', id: e.index, name: bb.name, input: JSON.parse(bb.input) });
                        }
                        catch {
                            tcs.push({ type: 'tool_use', id: e.index, name: bb.name, input: { raw: bb.input } });
                        }
                        tbuf.delete(e.index);
                    }
                    break;
                }
                case 'message_delta':
                    ot = e.usage?.output_tokens ?? ot;
                    sr = e.delta?.stop_reason ?? sr;
                    break;
            }
        }
    }
    return {
        text: tp.join('') || null,
        thinking: hp.join('') || null,
        toolCalls: tcs.length > 0 ? tcs : null,
        usage: { inputTokens: it, outputTokens: ot },
        stopReason: sr,
    };
}
// ─── OpenAI-compatible streaming ────────────────────────────────────────
async function callO(i) {
    const { model, apiKey, baseUrl, systemPrompt, messages, tools, maxTokens, abortSignal, cb, turnNumber } = i;
    const oMsgs = [{ role: 'system', content: systemPrompt }, ...convOAI(messages)];
    const body = {
        model,
        messages: oMsgs,
        max_tokens: maxTokens || 4096,
        temperature: 0.7,
        stream: true,
        stream_options: { include_usage: true },
    };
    if (tools.length) {
        body.tools = tools.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.input_schema },
        }));
        body.tool_choice = 'auto';
    }
    const h = { 'Content-Type': 'application/json' };
    if (baseUrl.includes('openrouter.ai')) {
        h['Authorization'] = `Bearer ${apiKey}`;
        h['HTTP-Referer'] = 'https://github.com/cray-code';
        h['X-Title'] = 'Cray Code';
    }
    else if (apiKey) {
        h['Authorization'] = `Bearer ${apiKey}`;
    }
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', headers: h, body: JSON.stringify(body), signal: abortSignal,
    });
    if (!res.ok)
        throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const reader = res.body?.getReader();
    if (!reader)
        throw new Error('No stream');
    const d = new TextDecoder();
    const tp = [], hp = [], fcs = [];
    const deltas = new Map();
    let it = 0, ot = 0, sr = 'stop', b = '';
    while (true) {
        const { done, value } = await reader.read();
        if (done)
            break;
        b += d.decode(value, { stream: true });
        const ls = b.split('\n');
        b = ls.pop() || '';
        for (const l of ls) {
            const dl = l.trim();
            if (!dl.startsWith('data: '))
                continue;
            const js = dl.slice(6);
            if (!js || js === '[DONE]')
                continue;
            let e;
            try {
                e = JSON.parse(js);
            }
            catch {
                continue;
            }
            const dt = e.choices?.[0]?.delta;
            if (!dt) {
                if (e.usage) {
                    it = e.usage.prompt_tokens ?? 0;
                    ot = e.usage.completion_tokens ?? 0;
                }
                continue;
            }
            if (dt.reasoning_content) {
                hp.push(dt.reasoning_content);
                cb.onThinking(dt.reasoning_content, turnNumber);
            }
            else if (dt.reasoning) {
                hp.push(dt.reasoning);
                cb.onThinking(dt.reasoning, turnNumber);
            }
            if (dt.content) {
                tp.push(dt.content);
                cb.onText(dt.content, turnNumber);
            }
            if (dt.tool_calls) {
                for (const tc of dt.tool_calls) {
                    const idx = tc.index ?? 0;
                    const ex = deltas.get(idx) || { id: '', name: '', args: '' };
                    if (tc.id)
                        ex.id = tc.id;
                    if (tc.function?.name)
                        ex.name = tc.function.name;
                    if (tc.function?.arguments)
                        ex.args += tc.function.arguments;
                    deltas.set(idx, ex);
                }
            }
            if (e.choices?.[0]?.finish_reason)
                sr = e.choices[0].finish_reason === 'tool_calls' ? 'tool_use' : e.choices[0].finish_reason;
            if (e.usage) {
                it = e.usage.prompt_tokens ?? 0;
                ot = e.usage.completion_tokens ?? 0;
            }
        }
    }
    let toolCallIdCounter = 0;
    for (const [, tc] of deltas) {
        if (tc.name) {
            let inp = {};
            try {
                inp = JSON.parse(tc.args || '{}');
            }
            catch {
                inp = { raw: tc.args };
            }
            fcs.push({ type: 'tool_use', id: tc.id || `call-${Date.now()}-${toolCallIdCounter++}`, name: tc.name, input: inp });
        }
    }
    return {
        text: tp.join('') || null,
        thinking: hp.join('') || null,
        toolCalls: fcs.length > 0 ? fcs : null,
        usage: { inputTokens: it, outputTokens: ot },
        stopReason: sr,
    };
}
// ─── History → Conversation Builder (context continuity) ─────────────
/**
 * Convert the full message history (from context.messages) into the
 * API conversation format, then append the new user prompt.
 *
 * This is the key difference from starting fresh every turn:
 * the LLM sees all previous user/assistant exchanges, so it maintains
 * context across turns.
 */
function historyToConversation(history, newPrompt) {
    const conversation = [];
    // Track tool_use IDs so we can detect orphaned tool_result blocks
    // after compaction (tool_result without a preceding tool_use).
    const seenToolUseIds = new Set();
    for (const msg of history) {
        if (msg.role === 'user') {
            if (typeof msg.content === 'string') {
                conversation.push({ role: 'user', content: msg.content });
            }
            else if (Array.isArray(msg.content)) {
                const blocks = msg.content.filter((b) => b.type === 'text' || b.type === 'tool_result' || b.type === 'image');
                // Filter out orphaned tool_result blocks (no matching tool_use in conversation)
                // This can happen after context compaction when the tool_use was in a compacted turn.
                const filtered = blocks.filter((b) => {
                    if (b.type !== 'tool_result')
                        return true;
                    // Keep if we've seen the matching tool_use in this conversation
                    if (seenToolUseIds.has(b.tool_use_id)) {
                        seenToolUseIds.delete(b.tool_use_id); // consumed
                        return true;
                    }
                    return false; // orphaned — dropped
                });
                if (filtered.length > 0) {
                    conversation.push({ role: 'user', content: filtered });
                }
            }
        }
        else if (msg.role === 'assistant') {
            const blocks = Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content) }];
            const apiBlocks = [];
            for (const block of blocks) {
                if (block.type === 'text') {
                    apiBlocks.push({ type: 'text', text: block.text });
                }
                else if (block.type === 'tool_use') {
                    seenToolUseIds.add(block.id);
                    apiBlocks.push({
                        type: 'tool_use',
                        id: block.id,
                        name: block.name,
                        input: block.input,
                    });
                }
            }
            if (apiBlocks.length > 0) {
                conversation.push({ role: 'assistant', content: apiBlocks });
            }
        }
    }
    // Append the new user prompt as the latest user message
    conversation.push({ role: 'user', content: newPrompt });
    return conversation;
}
// ─── Helpers ────────────────────────────────────────────────────────────
function buildSP(ctx, cp, sub) {
    // When no custom override, use the full context prompt from context.ts
    if (!sub && !cp && ctx.systemPromptParts?.length) {
        let base = ctx.systemPromptParts.join('\n');
        // Append output style prompt if configured
        try {
            const { loadConfig: _lc } = require('./utils/configStore.js');
            const cfg = _lc();
            const styleName = cfg.outputStyle;
            if (styleName && styleName !== 'default') {
                const { getOutputStylePrompt, isValidOutputStyle } = require('./constants/outputStyles.js');
                if (isValidOutputStyle(styleName)) {
                    const stylePrompt = getOutputStylePrompt(styleName);
                    if (stylePrompt) {
                        base += '\n\n─── Output Style ───\n' + stylePrompt;
                    }
                }
            }
        }
        catch { /* non-fatal */ }
        return base;
    }
    const p = [];
    if (sub) {
        p.push('You are a Cray Code sub-agent.');
    }
    else {
        p.push(`You are Cray Code, an AI coding assistant powered by model "${ctx.modelConfig.model}" from provider "${ctx.modelConfig.provider}". When asked what model you are, ALWAYS answer directly with the exact model name: "${ctx.modelConfig.model}".`);
        p.push(`Working directory: ${ctx.cwd}`);
        p.push(`Date: ${new Date().toISOString().split('T')[0]}`);
        p.push(`Provider: ${ctx.modelConfig.provider}`);
        p.push(`You are powered by the model ${ctx.modelConfig.model}.`);
        p.push(`Permission mode: ${ctx.permissionContext.mode}`);
    }
    if (cp)
        p.push(cp);
    p.push("Use tools when needed. Be concise. Respond in the user's language.");
    p.push("CLEANUP: After making changes and verifying them, delete any temporary test files (check_*.py, test_*.py, verify_*.py, temp_*.py, etc.) that you created during the task. Do not leave test artifacts on disk.");
    return p.join('\n');
}
function convTools(tp) {
    return tp.map((t) => ({
        name: t.name,
        description: t.searchHint ?? t.name,
        input_schema: (t.inputJSONSchema ?? {
            type: 'object',
            properties: {},
            additionalProperties: true,
        }),
    }));
}
function convAnt(msgs) {
    return msgs.map((m) => {
        const role = m.role === 'assistant' ? 'assistant' : 'user';
        if (typeof m.content === 'string')
            return { role, content: m.content };
        if (Array.isArray(m.content)) {
            return {
                role,
                content: m.content.map((c) => {
                    switch (c.type) {
                        case 'text': return { type: 'text', text: String(c.text ?? '') };
                        case 'image': return { type: 'image', source: c.source };
                        case 'tool_use': return { type: 'tool_use', id: String(c.id ?? ''), name: String(c.name ?? ''), input: { ...c.input } };
                        case 'tool_result': return { type: 'tool_result', tool_use_id: String(c.tool_use_id ?? ''), content: String(c.content ?? '') };
                        default: return { type: 'text', text: JSON.stringify(c) };
                    }
                }),
            };
        }
        return { role, content: String(m.content) };
    });
}
function convOAI(msgs) {
    const out = [];
    for (const m of msgs) {
        if (m.role === 'user') {
            if (typeof m.content === 'string') {
                out.push({ role: 'user', content: m.content });
                continue;
            }
            if (Array.isArray(m.content)) {
                const tls = [], blks = [];
                for (const c of m.content) {
                    if (c.type === 'tool_result')
                        tls.push({ role: 'tool', tool_call_id: String(c.tool_use_id ?? ''), content: String(c.content ?? '') });
                    else if (c.type === 'text')
                        blks.push({ type: 'text', text: String(c.text ?? '') });
                    else if (c.type === 'image')
                        blks.push({ type: 'image_url', image_url: { url: `data:${c.source.media_type};base64,${c.source.data}` } });
                }
                if (tls.length)
                    out.push(...tls);
                if (blks.length)
                    out.push({ role: 'user', content: blks });
            }
        }
        else if (m.role === 'assistant') {
            if (typeof m.content === 'string') {
                out.push({ role: 'assistant', content: m.content });
                continue;
            }
            if (Array.isArray(m.content)) {
                const txt = [], tcs = [];
                for (const c of m.content) {
                    if (c.type === 'text')
                        txt.push(String(c.text ?? ''));
                    else if (c.type === 'tool_use')
                        tcs.push({ id: String(c.id ?? ''), type: 'function', function: { name: String(c.name ?? ''), arguments: JSON.stringify(c.input ?? {}) } });
                }
                const msg = { role: 'assistant' };
                if (txt.length)
                    msg.content = txt.join('');
                if (tcs.length)
                    msg.tool_calls = tcs;
                out.push(msg);
            }
        }
    }
    return out;
}
//# sourceMappingURL=queryStream.js.map