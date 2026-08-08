/**
 * query.ts — Unified streaming query engine for Cray Code.
 *
 * The single query() async generator replaces both the old non-streaming
 * query.ts and the streaming queryStream.ts. Every API call uses streaming;
 * the generator yields fine-grained QueryEvents that the REPL consumes
 * via for-await and dispatches through handleMessageFromStream().
 *
 * Claude Code pattern: query.ts is the core turn loop that calls the API,
 * executes tools, and yields events.
 */
import { findTool } from './Tool.js';
import { buildToolPool } from './tools.js';
import { hasPermissionsToUseTool } from './services/permissions.js';
import { streamLLM, streamLLMAccumulated } from './services/llm.js';
import { isRetryableError, isTransientError, parseTokenOverflowError, calculateAdjustedMaxTokens, getRetryDelay, extractRetryAfter, } from './services/retry.js';
// ─── Constants ────────────────────────────────────────────────────────────
/** Rough estimate: 1 token ≈ 4 characters */
const TOKEN_EST_CHARS = 4;
/** Auto-compact when estimated tokens exceed this threshold */
const AUTO_COMPACT_THRESHOLD = 36_000;
/** Max chars per tool result before truncation */
const MAX_TOOL_RESULT_CHARS = 8_000;
/** Max retries for transient API errors (429, 503).
 *  Configurable via CRAY_MAX_RETRIES env var (default 10, matching Claude Code). */
const MAX_API_RETRIES = parseInt(process.env.CRAY_MAX_RETRIES || '10', 10);
/** Default max turns when not specified */
const DEFAULT_MAX_TURNS = 200;
/** Hard cap on total output tokens before forced exit */
const MAX_TOTAL_OUTPUT_TOKENS = 100_000;
/** Consecutive empty-response turns before forced exit */
const MAX_LOW_OUTPUT_TURNS = 3;
/** Work tools that indicate actual modifications requiring verification */
const WORK_TOOLS = new Set(['write', 'edit', 'bash', 'shell', 'exec', 'agent', 'task']);
/** Max tool-calling turns during verification phase */
const MAX_VERIFICATION_TURNS = 3;
// ─── Permission resolver (bridge from REPL's askState) ────────────────────
//
// When an interactive REPL is running, the REPL screen registers a resolver
// that shows a TUI permission dialog.  In headless / SDK / agent mode there
// is no interactive user, so resolvePermission() must return 'deny' — the
// only safe default when nobody is available to make the decision.
//
// Headless callers that genuinely want auto-approval should set the
// `headlessAutoApprove` context flag (which flips the default to 'allow'
// only for 'ask'-classified tools) or register their own resolver.
let permissionResolver = null;
export function setPermissionResolver(fn) {
    permissionResolver = fn;
}
async function resolvePermission(toolName, message, context) {
    if (permissionResolver)
        return permissionResolver(toolName, message);
    // Headless mode: deny by default.  resolvePermission() is only called
    // for tools classified as 'ask' — if there is nobody to *ask*, the only
    // safe answer is 'deny'.  Headless callers that need auto-approval can
    // set context.headlessAutoApprove to opt in explicitly.
    let defaultBehavior = 'deny';
    if (context.headlessAutoApprove === true) {
        defaultBehavior = 'allow';
        context.logDebug?.(`[Permission] Headless auto-approve: allowing "${toolName}"`);
    }
    else {
        context.logDebug?.(`[Permission] Headless mode: denying "${toolName}" (no resolver configured)`);
    }
    return defaultBehavior;
}
// ─── Main Query Generator ─────────────────────────────────────────────────
/**
 * Core query async generator — yields events as the agent loop runs.
 *
 * Usage:
 *   for await (const event of query({ prompt, context })) {
 *     handleMessageFromStream(event, callbacks);
 *   }
 */
export async function* query(input) {
    const startTime = Date.now();
    const { prompt, context, systemPrompt, allowedTools, isSubAgent = false, accumulated = false, } = input;
    const { modelConfig } = context;
    const provider = modelConfig.provider;
    const model = input.model ?? modelConfig.model;
    const apiKey = modelConfig.apiKey;
    const maxTurns = input.maxTurns ?? DEFAULT_MAX_TURNS;
    const messages = [];
    // Validate API key
    if (!apiKey && provider !== 'ollama') {
        yield { type: 'error', message: 'No API key configured. Run `cray --setup` first.' };
        yield doneEvent(messages, 0, startTime, 0, 0);
        return;
    }
    // Build tool pool
    let toolPool = isSubAgent && allowedTools
        ? buildToolPool(context.permissionContext).filter((t) => allowedTools.includes(t.name))
        : buildToolPool(context.permissionContext);
    let providerTools = convertTools(toolPool);
    // Build system prompt
    const fullSystemPrompt = buildSystemPrompt(context, systemPrompt, isSubAgent);
    // Build conversation from full message history
    const userContent = input.userContent ?? prompt;
    const conversation = historyToConversation(context.messages || [], userContent);
    // Mutable state
    let turnCount = 0;
    let totalIn = 0;
    let totalOut = 0;
    let allowAll = false;
    let workToolsUsed = false;
    let anyToolsUsed = false;
    let verified = false;
    let verifyTurns = 0;
    let compacted = false;
    /** Index up to which compactConversation has already processed entries.
     *  On subsequent calls, only entries at or after this index need processing. */
    let compactedUpTo = 0;
    let lowOutputStreak = 0;
    let prevPlanMode = false;
    // max_tokens escalation (Claude Code pattern): 8K → 32K → 64K on output exhaustion
    let maxTokensEscalated = false;
    let maxTokensDoubled = false;
    const MAX_OUTPUT_TOKENS_HARD_LIMIT = modelConfig.maxTokens > 0
        ? Math.min(modelConfig.maxTokens * 8, 65536)
        : 65536;
    let currentMaxTokens = modelConfig.maxTokens || 8192;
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
    enforcePlanMode();
    // ── Main turn loop ──────────────────────────────────────────────────
    while (true) {
        // Turn limit
        if (turnCount >= maxTurns) {
            yield { type: 'error', message: `Max turns (${maxTurns}) reached.` };
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        // Token budget
        if (totalOut > MAX_TOTAL_OUTPUT_TOKENS) {
            yield { type: 'error', message: `Token budget exceeded (${totalOut} output tokens).` };
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        // Abort check
        if (context.abortSignal?.aborted) {
            yield { type: 'cancelled', message: 'Cancelled by user.' };
            break;
        }
        // Auto-compaction
        const estTokens = estimateConvTokens(conversation);
        if (!compacted && estTokens > AUTO_COMPACT_THRESHOLD) {
            const keepIdx = Math.max(conversation.length - 8, 4);
            const compactMsg = buildCompactSummary(conversation, keepIdx);
            conversation.splice(0, keepIdx, { role: 'user', content: compactMsg });
            compacted = true;
            compactedUpTo = 0; // Conversation restructured — reset incremental state
            const saved = estTokens - estimateConvTokens(conversation);
            context.logDebug?.(`[Compact] saved ~${saved} tokens, conversation now ${conversation.length} messages`);
        }
        turnCount++;
        context.logDebug?.(`[Turn ${turnCount}] ${provider}/${model}`);
        yield { type: 'request_start', turn: turnCount, model };
        enforcePlanMode();
        // ── Call API with retry (Claude Code pattern: exponential backoff + jitter) ──
        let resp = null;
        // Token overflow recovery state (persists across retry attempts)
        let adjustedMaxTokens;
        for (let retry = 0; retry <= MAX_API_RETRIES; retry++) {
            try {
                // Compact conversation BEFORE each API call to prevent context
                // bloat from accumulated tool results. historyToConversation only
                // runs once at query() entry — within the loop, tool results
                // accumulate in `conversation` directly and can push the total
                // over provider limits (DeepSeek: HTTP 400 on oversized messages).
                compactConversation(conversation, compactedUpTo);
                compactedUpTo = conversation.length;
                const effectiveMaxTokens = adjustedMaxTokens ?? currentMaxTokens;
                if (accumulated) {
                    // Headless/SDK mode: accumulate internally, don't yield deltas
                    resp = await streamLLMAccumulated({
                        provider, model, apiKey,
                        baseUrl: modelConfig.baseUrl,
                        systemPrompt: fullSystemPrompt,
                        messages: conversation,
                        tools: providerTools,
                        maxTokens: effectiveMaxTokens,
                        abortSignal: context.abortSignal,
                    });
                }
                else {
                    // Interactive mode: yield streaming events for real-time UI
                    const streamEvents = {
                        provider, model, apiKey,
                        baseUrl: modelConfig.baseUrl,
                        systemPrompt: fullSystemPrompt,
                        messages: conversation,
                        tools: providerTools,
                        maxTokens: effectiveMaxTokens,
                        abortSignal: context.abortSignal,
                    };
                    let ttftMs;
                    let respInputTokens = 0;
                    let respOutputTokens = 0;
                    let respStopReason = 'end_turn';
                    const toolBuf = new Map();
                    const respToolCalls = [];
                    const respTextParts = [];
                    const respThinkingParts = [];
                    let respThinkingStart = 0;
                    let streamError = null;
                    for await (const sEvent of streamLLM(streamEvents)) {
                        const wrapper = { type: 'stream_event', event: sEvent };
                        if (sEvent.type === 'content_block_delta' && !ttftMs) {
                            ttftMs = Date.now();
                            wrapper.ttftMs = ttftMs;
                        }
                        // Stream errors: yield as-is so the REPL error banner shows the
                        // real message (e.g. "API 429: rate limit exceeded"). Then break
                        // the for-await — no point trying to accumulate from this stream.
                        if (sEvent.type === 'error') {
                            streamError = sEvent.message;
                            yield wrapper;
                            break;
                        }
                        yield wrapper;
                        switch (sEvent.type) {
                            case 'message_start':
                                respInputTokens = sEvent.usage?.input_tokens ?? 0;
                                break;
                            case 'content_block_start':
                                if (sEvent.content_block.type === 'tool_use') {
                                    toolBuf.set(String(sEvent.index), {
                                        name: sEvent.content_block.name,
                                        input: '',
                                    });
                                }
                                break;
                            case 'content_block_delta':
                                if (sEvent.delta.type === 'text_delta') {
                                    respTextParts.push(sEvent.delta.text);
                                }
                                else if (sEvent.delta.type === 'thinking_delta') {
                                    if (!respThinkingStart)
                                        respThinkingStart = Date.now();
                                    respThinkingParts.push(sEvent.delta.thinking);
                                }
                                else if (sEvent.delta.type === 'input_json_delta') {
                                    const b = toolBuf.get(String(sEvent.index));
                                    if (b)
                                        b.input += sEvent.delta.partial_json;
                                }
                                break;
                            case 'content_block_stop': {
                                const b = toolBuf.get(String(sEvent.index));
                                if (b) {
                                    let parsedInput = {};
                                    try {
                                        parsedInput = JSON.parse(b.input);
                                    }
                                    catch {
                                        parsedInput = { raw: b.input };
                                    }
                                    respToolCalls.push({
                                        type: 'tool_use',
                                        id: String(sEvent.index),
                                        name: b.name,
                                        input: parsedInput,
                                    });
                                    toolBuf.delete(String(sEvent.index));
                                }
                                break;
                            }
                            case 'message_delta':
                                respOutputTokens = sEvent.usage.output_tokens;
                                respStopReason = sEvent.delta.stop_reason;
                                break;
                        }
                    }
                    // If the stream errored out, check whether we can retry.
                    // Stream errors (HTTP 400/429/503 from llm.ts) are yielded as events,
                    // NOT thrown — so the catch block below never sees them. We must
                    // convert retryable stream errors into thrown errors here so the
                    // retry loop handles them uniformly.
                    if (streamError) {
                        context.logDebug?.(`[LLM Stream Error] ${streamError}`);
                        // If we got partial content before the error, use what we have
                        const hasContent = respTextParts.length > 0 || respToolCalls.length > 0 || respThinkingParts.length > 0;
                        if (hasContent) {
                            // Partial response exists. Proceed with what we have and let
                            // the model continue in the next turn (the error was already
                            // surfaced in the UI via the stream_event yield above).
                        }
                        else {
                            // No response at all — throw so the retry catch block handles it.
                            // This enables exponential-backoff retry for 429/503/502/529,
                            // token-overflow recovery for context-limit errors, and proper
                            // bail-out for non-retryable errors.
                            throw new Error(streamError);
                        }
                    }
                    resp = {
                        text: respTextParts.join('') || null,
                        thinking: respThinkingParts.join('') || null,
                        thinkingElapsed: respThinkingStart > 0 ? (Date.now() - respThinkingStart) / 1000 : 0,
                        toolCalls: respToolCalls.length > 0 ? respToolCalls : null,
                        usage: { inputTokens: respInputTokens, outputTokens: respOutputTokens },
                        stopReason: respStopReason,
                    };
                }
                break; // success
            }
            catch (err) {
                if (err.name === 'AbortError') {
                    yield { type: 'cancelled', message: 'Cancelled by user.' };
                    yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
                    return;
                }
                // ── Token overflow recovery (Claude Code pattern) ──────────────
                // Parse "input length and max_tokens exceed context limit" errors
                // and adjust max_tokens to fit within the remaining context window.
                const overflow = parseTokenOverflowError(err);
                if (overflow) {
                    const adjusted = calculateAdjustedMaxTokens(overflow);
                    if (adjusted !== null) {
                        context.logDebug?.(`[Token Overflow] input=${overflow.inputTokens} max=${overflow.maxTokens} limit=${overflow.contextLimit} → adjusted max_tokens=${adjusted}`);
                        adjustedMaxTokens = adjusted;
                        continue; // Retry immediately with adjusted tokens
                    }
                    // Context truly exhausted — can't fit even minimum output
                    context.logDebug?.('[Token Overflow] Context exhausted, cannot adjust');
                }
                // ── Error classification (Claude Code pattern) ─────────────────
                // Use proper HTTP status-aware classification instead of string matching.
                const retryable = isRetryableError(err);
                if (retryable && retry < MAX_API_RETRIES) {
                    // Exponential backoff with jitter + Retry-After header respect
                    const retryAfterSec = extractRetryAfter(err);
                    const delayMs = getRetryDelay(retry + 1, retryAfterSec);
                    context.logDebug?.(`[Retry ${retry + 1}/${MAX_API_RETRIES}] ${err.message || err}, waiting ${delayMs}ms${retryAfterSec ? ` (Retry-After: ${retryAfterSec}s)` : ''}`);
                    // Yield a transient status message so the REPL shows what's happening
                    if (isTransientError(err)) {
                        yield {
                            type: 'error',
                            message: `API temporarily unavailable, retrying in ${Math.round(delayMs / 1000)}s... (attempt ${retry + 1}/${MAX_API_RETRIES})`,
                        };
                    }
                    await new Promise((r, reject) => {
                        const t = setTimeout(r, delayMs);
                        const onAbort = () => { clearTimeout(t); reject(new Error('Aborted')); };
                        context.abortSignal?.addEventListener('abort', onAbort, { once: true });
                    });
                    continue;
                }
                context.logDebug?.(`[LLM Error] ${err.message}`);
                yield { type: 'error', message: `LLM API call failed: ${err.message.slice(0, 300)}` };
                yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
                return;
            }
        }
        if (!resp) {
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        totalIn += resp.usage.inputTokens;
        totalOut += resp.usage.outputTokens;
        // Diminishing returns check
        if (!resp.text && !resp.toolCalls?.length && !resp.thinking) {
            lowOutputStreak++;
        }
        else {
            lowOutputStreak = 0;
        }
        if (lowOutputStreak >= MAX_LOW_OUTPUT_TURNS) {
            yield { type: 'error', message: `Model stopped producing output (${MAX_LOW_OUTPUT_TURNS} empty turns). Forcing exit.` };
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        // ── max_tokens escalation (Claude Code pattern) ────────────────────
        // When the model is cut off mid-response (stop_reason: max_tokens/length),
        // escalate max_tokens and inject a continuation prompt so the model
        // can finish its output without the user manually retrying.
        if (resp.stopReason === 'max_tokens' ||
            resp.stopReason === 'length') {
            if (!maxTokensEscalated) {
                // First escalation: 4x the current max
                maxTokensEscalated = true;
                const prevMaxTokens = currentMaxTokens;
                currentMaxTokens = Math.min(currentMaxTokens * 4, MAX_OUTPUT_TOKENS_HARD_LIMIT);
                context.logDebug?.(`[MaxTokens] Escalated from ${prevMaxTokens} → ${currentMaxTokens} (stop_reason: ${resp.stopReason})`);
                conversation.push({
                    role: 'user',
                    content: 'You were cut off. Please continue from where you left off. ' +
                        'Do not repeat what you already said — pick up exactly where the previous message stopped.',
                });
                // Don't add the truncated assistant message to conversation yet —
                // let the model continue and produce a clean response.
                // But do record the partial text/thinking in messages for the UI.
                const partialContent = [];
                if (resp.thinking)
                    partialContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
                if (resp.text)
                    partialContent.push({ type: 'text', text: resp.text });
                messages.push({
                    role: 'assistant',
                    id: `msg-partial-${Date.now()}-${turnCount}`,
                    timestamp: Date.now(),
                    model,
                    stopReason: resp.stopReason,
                    usage: { inputTokens: totalIn, outputTokens: totalOut },
                    content: partialContent,
                });
                continue; // Restart the turn with escalated max_tokens
            }
            else if (!maxTokensDoubled) {
                // Second escalation: double again (up to hard cap)
                maxTokensDoubled = true;
                const prevMaxTokens = currentMaxTokens;
                currentMaxTokens = Math.min(currentMaxTokens * 2, MAX_OUTPUT_TOKENS_HARD_LIMIT);
                if (currentMaxTokens > prevMaxTokens) {
                    context.logDebug?.(`[MaxTokens] Second escalation: ${prevMaxTokens} → ${currentMaxTokens}`);
                    conversation.push({
                        role: 'user',
                        content: 'Please continue your response directly. ' +
                            'Do NOT repeat anything — output ONLY the remaining content.',
                    });
                    // Record partial content for UI
                    const partialContent = [];
                    if (resp.thinking)
                        partialContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
                    if (resp.text)
                        partialContent.push({ type: 'text', text: resp.text });
                    messages.push({
                        role: 'assistant',
                        id: `msg-partial2-${Date.now()}-${turnCount}`,
                        timestamp: Date.now(),
                        model,
                        stopReason: resp.stopReason,
                        usage: { inputTokens: totalIn, outputTokens: totalOut },
                        content: partialContent,
                    });
                    continue;
                }
            }
            // Third+ time: proceed with what we have — can't escalate further
            context.logDebug?.('[MaxTokens] Hard cap reached, proceeding with partial output');
        }
        // Yield thinking_done event
        if (resp.thinking) {
            yield {
                type: 'thinking_done',
                fullText: resp.thinking,
                elapsed: resp.thinkingElapsed,
                turn: turnCount,
            };
        }
        // ── No tool calls → text response ────────────────────────────────
        if (!resp.toolCalls || resp.toolCalls.length === 0) {
            conversation.push({
                role: 'assistant',
                content: [
                    ...(resp.thinking ? [{ type: 'thinking', thinking: resp.thinking }] : []),
                    ...(resp.text ? [{ type: 'text', text: resp.text }] : []),
                ],
            });
            // Verification phase
            if (workToolsUsed && !verified) {
                verified = true;
                // Push the assistant text response to messages so the UI can finalize it
                // BEFORE starting the verification turn. Without this, the streaming text
                // the user is reading gets abruptly cleared when content_block_start fires
                // on the next API call, causing visible flickering.
                if (resp.text || resp.thinking) {
                    const finalContent = [];
                    if (resp.thinking)
                        finalContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
                    if (resp.text)
                        finalContent.push({ type: 'text', text: resp.text });
                    messages.push({
                        role: 'assistant',
                        id: `msg-${Date.now()}-${turnCount}`,
                        timestamp: Date.now(),
                        model,
                        stopReason: 'end_turn',
                        usage: { inputTokens: totalIn, outputTokens: totalOut },
                        content: finalContent,
                    });
                }
                const verifyMsg = [
                    '(Verification step)',
                    'Quickly verify your changes:',
                    '  - Run terminal checks (imports, syntax). Do NOT re-read files.',
                    '  - Clean up any temporary test files.',
                    '  - Then summarize what was done and present the result.',
                    'Keep it short — one or two checks max.',
                ].join('\n');
                conversation.push({ role: 'user', content: verifyMsg });
                messages.push({
                    role: 'user', id: `verify-${Date.now()}`, timestamp: Date.now(),
                    content: [{ type: 'text', text: verifyMsg }],
                });
                yield { type: 'verification', phase: 'start' };
                continue;
            }
            if (verified) {
                yield { type: 'verification', phase: 'done' };
            }
            // Nudge on early non-action turns.
            // If the model responds with text (instead of tool calls) on turns 1-3,
            // it's "describing intent" — push it to actually use tools.
            if (!anyToolsUsed && turnCount <= 3 && resp.text) {
                const isFinal = turnCount === 3;
                const nudgeMsg = isFinal
                    ? [
                        'FINAL WARNING: You have responded with text for 3 turns without using any tools.',
                        'This is your LAST chance. On this turn you MUST use tools:',
                        '  - Read the relevant files first',
                        '  - Use Write/Edit to create or modify code',
                        '  - Use Bash to run commands',
                        'If you produce text-only again, the task will be marked as incomplete.',
                    ].join('\n')
                    : [
                        'IMPORTANT: You responded with text but did NOT use any tools.',
                        'The user asked you to PERFORM a task — not describe how you would do it.',
                        'Immediately use tools NOW:',
                        '  - Use Read tool to examine relevant files',
                        '  - Use Bash tool to run commands',
                        '  - Use Write/Edit tools to create or modify files',
                        '  - Use Glob/Grep to search the codebase',
                        'Do NOT write another text description. Use tools THIS turn.',
                    ].join('\n');
                conversation.push({ role: 'user', content: nudgeMsg });
                messages.push({
                    role: 'user', id: `nudge-${Date.now()}`, timestamp: Date.now(),
                    content: [{ type: 'text', text: nudgeMsg }],
                });
                continue;
            }
            // Build final assistant message
            const finalContent = [];
            if (resp.thinking)
                finalContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
            if (resp.text)
                finalContent.push({ type: 'text', text: resp.text });
            messages.push({
                role: 'assistant',
                id: `msg-${Date.now()}-${turnCount}`,
                timestamp: Date.now(),
                model,
                stopReason: resp.stopReason,
                usage: { inputTokens: totalIn, outputTokens: totalOut },
                content: finalContent,
            });
            yield {
                type: 'turn_end',
                turn: turnCount,
                usage: resp.usage,
                totalInputTokens: totalIn,
                totalOutputTokens: totalOut,
            };
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        // ── Tool calls detected ────────────────────────────────────────────
        if (verified)
            verifyTurns++;
        if (verified && verifyTurns > MAX_VERIFICATION_TURNS) {
            const finalText = resp.text || '(Verification completed. Changes are in place.)';
            const finalContent = [];
            if (resp.thinking)
                finalContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
            finalContent.push({ type: 'text', text: finalText });
            messages.push({
                role: 'assistant',
                id: `msg-${Date.now()}-${turnCount}`,
                timestamp: Date.now(),
                model,
                stopReason: 'end_turn',
                usage: { inputTokens: totalIn, outputTokens: totalOut },
                content: finalContent,
            });
            yield { type: 'turn_end', turn: turnCount, usage: resp.usage, totalInputTokens: totalIn, totalOutputTokens: totalOut };
            yield { type: 'verification', phase: 'done' };
            yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
            return;
        }
        // Build assistant message with tool calls
        const aContent = [];
        if (resp.thinking)
            aContent.push({ type: 'thinking', thinking: resp.thinking, signature: '' });
        if (resp.text)
            aContent.push({ type: 'text', text: resp.text });
        aContent.push(...resp.toolCalls);
        messages.push({
            role: 'assistant',
            id: `msg-${Date.now()}-${turnCount}`,
            timestamp: Date.now(),
            model,
            stopReason: 'tool_use',
            usage: { inputTokens: totalIn, outputTokens: totalOut },
            content: aContent,
        });
        conversation.push({
            role: 'assistant',
            content: [
                ...(resp.thinking ? [{ type: 'thinking', thinking: resp.thinking }] : []),
                ...(resp.text ? [{ type: 'text', text: resp.text }] : []),
                ...resp.toolCalls.map(t => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input })),
            ],
        });
        // ── Execute tools ─────────────────────────────────────────────────
        const results = [];
        for (const tu of resp.toolCalls) {
            if (context.abortSignal?.aborted) {
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: 'Cancelled.', isError: true, turn: turnCount };
                results.push({ toolUseId: tu.id, content: 'Cancelled.', isError: true });
                continue;
            }
            yield { type: 'tool_start', toolId: tu.id, toolName: tu.name, input: tu.input, turn: turnCount };
            if (WORK_TOOLS.has(tu.name))
                workToolsUsed = true;
            anyToolsUsed = true;
            const tool = findTool(toolPool, tu.name);
            if (!tool) {
                const m = `Tool "${tu.name}" not found.`;
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: turnCount };
                results.push({ toolUseId: tu.id, content: m, isError: true });
                continue;
            }
            // Permission check
            const pr = await hasPermissionsToUseTool(tool, tu.input, context.permissionContext);
            if (pr.behavior === 'deny') {
                const m = pr.message || 'Denied.';
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: turnCount };
                results.push({ toolUseId: tu.id, content: m, isError: true });
                continue;
            }
            if (pr.behavior === 'ask') {
                if (!allowAll) {
                    const ans = await resolvePermission(tu.name, pr.message || `Allow ${tu.name}?`, context);
                    if (ans === 'deny') {
                        const m = 'User denied.';
                        yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: m, isError: true, turn: turnCount };
                        results.push({ toolUseId: tu.id, content: m, isError: true });
                        continue;
                    }
                    if (ans === 'allowAll')
                        allowAll = true;
                }
            }
            // Execute
            try {
                const tCtx = { ...context, abortSignal: context.abortSignal, writeProgress(_d) { } };
                const r = await tool.call(tu.input, tCtx);
                const c = truncateResult(r.content ?? JSON.stringify(r.data));
                yield {
                    type: 'tool_end',
                    toolId: tu.id, toolName: tu.name, result: c,
                    isError: r.isError ?? false,
                    title: r.title,
                    newMessages: r.newMessages,
                    contextModifier: r.contextModifier,
                    turn: turnCount,
                };
                results.push({ toolUseId: tu.id, content: c, isError: r.isError ?? false });
                // Process newMessages from skill/agent tools
                if (r.newMessages?.length) {
                    for (const msg of r.newMessages) {
                        if (msg.role === 'user') {
                            conversation.push({
                                role: 'user',
                                content: typeof msg.content === 'string'
                                    ? msg.content
                                    : msg.content.map((bl) => bl.type === 'text' ? { type: 'text', text: bl.text } : { type: 'text', text: JSON.stringify(bl) }),
                            });
                        }
                    }
                }
                // Apply contextModifier (safe merge: prevent __proto__ / constructor pollution)
                if (r.contextModifier) {
                    const modified = r.contextModifier(context);
                    // Sanitize before Object.assign — strip __proto__, constructor, prototype
                    const sanitize = (obj) => {
                        if (!obj || typeof obj !== 'object')
                            return obj;
                        const clean = Array.isArray(obj) ? [] : {};
                        for (const key of Object.keys(obj)) {
                            if (key === '__proto__' || key === 'constructor' || key === 'prototype')
                                continue;
                            clean[key] = obj[key];
                        }
                        return clean;
                    };
                    Object.assign(context.permissionContext, sanitize(modified.permissionContext));
                    if (modified.permissionContext !== context.permissionContext) {
                        toolPool = buildToolPool(modified.permissionContext);
                        providerTools = convertTools(toolPool);
                    }
                    if (modified.modelConfig !== context.modelConfig) {
                        Object.assign(context.modelConfig, sanitize(modified.modelConfig));
                    }
                    if (modified.planMode !== undefined) {
                        context.planMode = modified.planMode;
                    }
                }
            }
            catch (err) {
                yield { type: 'tool_end', toolId: tu.id, toolName: tu.name, result: `Error: ${err.message}`, isError: true, turn: turnCount };
                results.push({ toolUseId: tu.id, content: `Error: ${err.message}`, isError: true });
            }
        }
        // Feed tool results back to conversation
        conversation.push({
            role: 'user',
            content: results.map(r => ({
                type: 'tool_result',
                tool_use_id: r.toolUseId,
                content: r.content,
                is_error: r.isError,
            })),
        });
        // Add tool results to messages for persistence
        messages.push({
            role: 'user',
            id: `tr-${Date.now()}-${turnCount}`,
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
            turn: turnCount,
            usage: { inputTokens: totalIn, outputTokens: totalOut },
            totalInputTokens: totalIn,
            totalOutputTokens: totalOut,
        };
    }
    yield doneEvent(messages, turnCount, startTime, totalIn, totalOut);
}
// ─── Helpers ──────────────────────────────────────────────────────────────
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
function truncateResult(content, maxChars = MAX_TOOL_RESULT_CHARS) {
    if (content.length <= maxChars)
        return content;
    return content.slice(0, maxChars) + `\n... [${content.length - maxChars} more chars truncated]`;
}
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
function doneEvent(msgs, turns, startTime, inputTokens, outputTokens) {
    return { type: 'done', messages: msgs, totalTurns: turns, elapsedMs: Date.now() - startTime, totalInputTokens: inputTokens, totalOutputTokens: outputTokens };
}
function convertTools(tp) {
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
function buildSystemPrompt(ctx, customPrompt, isSubAgent) {
    // The critical instruction that must ALWAYS be at the top of the prompt,
    // overriding any "How to Work" methodology that might encourage the model
    // to describe instead of execute.
    const ACT_NOW = '╔══════════════════════════════════════════════════╗\n║  CORE RULE: When asked to DO something,        ║\n║  use TOOLS on your FIRST response.             ║\n║  NEVER describe intent without using tools.    ║\n╚══════════════════════════════════════════════════╝';
    if (!isSubAgent && !customPrompt && ctx.systemPromptParts?.length) {
        // Prepend the ACT_NOW directive at the very top so it's the first thing
        // the model reads — before any "How to Work" methodology.
        return ACT_NOW + '\n\n' + ctx.systemPromptParts.join('\n');
    }
    const p = [];
    p.push(ACT_NOW);
    if (isSubAgent) {
        p.push('You are a Cray Code sub-agent. Complete your task efficiently and return results.');
    }
    else {
        p.push(`You are Cray Code, an AI coding assistant powered by model "${ctx.modelConfig.model}" from provider "${ctx.modelConfig.provider}".`);
        p.push(`Working directory: ${ctx.cwd}`);
        p.push(`Date: ${new Date().toISOString().split('T')[0]}`);
        p.push(`Permission mode: ${ctx.permissionContext.mode}`);
    }
    if (customPrompt)
        p.push(customPrompt);
    p.push("Use tools when needed. Be concise. Respond in the user's language.");
    p.push("CLEANUP: After making changes and verifying them, delete any temporary test files that you created during the task.");
    p.push("LEARN_FROM_ERRORS: If a Bash command fails, analyze the error and ADAPT your approach. Do NOT retry the same failing approach repeatedly.");
    p.push("ACT_IMMEDIATELY: When given a task, immediately use tools to start working. Do not describe what you will do — show your work through actions.");
    return p.join('\n');
}
// ─── History → Conversation Builder ──────────────────────────────────────
export function historyToConversation(history, newPrompt) {
    const conversation = [];
    // Track two things across the pass:
    //   seenToolUseIds — tool_use IDs whose tool_result has been matched (removed on match)
    //   allToolUseIds  — every tool_use ID ever seen (never removed)
    // After the pass, any ID still in seenToolUseIds is orphaned (no matching result).
    // Any ID in allToolUseIds that ISN'T in seenToolUseIds means the chain was
    // complete BUT the model never responded to the results. Both cases break
    // the OpenAI conversation contract: "assistant(tool_use) → tool → user"
    // is invalid — there must be an assistant response after tool messages.
    const seenToolUseIds = new Set();
    const allToolUseIds = new Set();
    for (const msg of history) {
        if (msg.role === 'user') {
            if (typeof msg.content === 'string') {
                conversation.push({ role: 'user', content: msg.content });
            }
            else if (Array.isArray(msg.content)) {
                const blocks = msg.content.filter((b) => b.type === 'text' || b.type === 'tool_result' || b.type === 'image');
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
            const blocks = Array.isArray(msg.content)
                ? msg.content
                : [{ type: 'text', text: String(msg.content) }];
            const apiBlocks = [];
            for (const block of blocks) {
                if (block.type === 'text') {
                    apiBlocks.push({ type: 'text', text: block.text });
                }
                else if (block.type === 'thinking') {
                    // Preserve thinking blocks for providers that require
                    // reasoning_content on subsequent turns (DeepSeek).
                    apiBlocks.push({ type: 'thinking', thinking: String(block.thinking ?? ''), signature: block.signature ?? '' });
                }
                else if (block.type === 'tool_use') {
                    seenToolUseIds.add(block.id);
                    allToolUseIds.add(block.id);
                    apiBlocks.push({ type: 'tool_use', id: block.id, name: block.name, input: block.input });
                }
            }
            if (apiBlocks.length > 0)
                conversation.push({ role: 'assistant', content: apiBlocks });
        }
    }
    // After processing all history, IDs still in `seenToolUseIds` are tool_use
    // blocks whose tool_result never appeared (orphaned). Those always need
    // stripping — they'd make the API see a dangling tool_use with no result.
    //
    // Additionally, IDs that WERE matched (in allToolUseIds but NOT in
    // seenToolUseIds) still need stripping: the conversation ends with
    // "assistant(tool_use) → tool" and the model never responded. OpenAI-
    // compatible APIs reject "tool → user" without an intervening assistant
    // messages (HTTP 400). Synthesize the tool results into a text note so
    // the model still sees what happened, then strip the raw blocks.
    const stripIds = new Set([...seenToolUseIds]);
    for (const id of allToolUseIds) {
        if (!seenToolUseIds.has(id))
            stripIds.add(id);
    }
    if (stripIds.size > 0) {
        // Collect tool results about to be stripped so we can synthesize them
        // into a text block the model can read.
        const synthLines = [];
        for (const entry of conversation) {
            if (!Array.isArray(entry.content))
                continue;
            if (entry.role === 'user') {
                for (const b of entry.content) {
                    if (b.type === 'tool_result' && stripIds.has(b.tool_use_id)) {
                        const short = String(b.content ?? '').slice(0, 200).replace(/\n/g, ' ');
                        synthLines.push(`  - ${b.is_error ? 'ERROR' : 'OK'}: ${short}${String(b.content ?? '').length > 200 ? '…' : ''}`);
                    }
                }
            }
        }
        // Strip the raw blocks
        for (const entry of conversation) {
            if (!Array.isArray(entry.content))
                continue;
            if (entry.role === 'assistant') {
                entry.content = entry.content.filter((b) => b.type !== 'tool_use' || !stripIds.has(b.id));
            }
            else if (entry.role === 'user') {
                entry.content = entry.content.filter((b) => b.type !== 'tool_result' || !stripIds.has(b.tool_use_id));
            }
        }
        // Remove entries that became empty
        for (let i = conversation.length - 1; i >= 0; i--) {
            const entry = conversation[i];
            if (Array.isArray(entry.content) && entry.content.length === 0) {
                conversation.splice(i, 1);
            }
        }
        // Synthesize tool results into the last assistant message as a text note.
        // This preserves the model's awareness of what happened while keeping
        // the API conversation well-formed.
        if (synthLines.length > 0) {
            const note = `<system-reminder>Tool execution results from your previous turn:\n${synthLines.join('\n')}\nYou can now continue. Do NOT re-execute these tools — their effects are already applied.</system-reminder>`;
            // Append the note to the LAST assistant message in the conversation
            // (not the last entry — that may be a user message after stripping).
            let appended = false;
            for (let i = conversation.length - 1; i >= 0; i--) {
                const entry = conversation[i];
                if (entry.role === 'assistant' && Array.isArray(entry.content)) {
                    entry.content.push({ type: 'text', text: note });
                    appended = true;
                    break;
                }
            }
            if (!appended) {
                conversation.push({ role: 'assistant', content: [{ type: 'text', text: note }] });
            }
        }
    }
    // Truncate old tool results to prevent context bloat from large file reads.
    // Each tool result is capped to prevent a single Read from consuming the
    // entire context window (e.g. snake_game.py at 95KB would waste ~24K tokens).
    const MAX_HISTORY_RESULT_CHARS = 3000;
    for (const entry of conversation) {
        if (!Array.isArray(entry.content))
            continue;
        if (entry.role === 'user') {
            for (const b of entry.content) {
                if (b.type === 'tool_result' &&
                    typeof b.content === 'string' &&
                    b.content.length > MAX_HISTORY_RESULT_CHARS) {
                    b.content = b.content.slice(0, MAX_HISTORY_RESULT_CHARS) +
                        `\n... [${b.content.length - MAX_HISTORY_RESULT_CHARS} more chars truncated for context]`;
                }
            }
        }
    }
    // Append the new user prompt. Skip if it's already the last user message
    // in the conversation (ctx.messages was pushed the user message by ReplScreen).
    const last = conversation[conversation.length - 1];
    const alreadyPresent = last?.role === 'user' &&
        typeof last.content === 'string' &&
        typeof newPrompt === 'string' &&
        last.content === newPrompt;
    if (!alreadyPresent) {
        conversation.push({ role: 'user', content: newPrompt });
    }
    return conversation;
}
// ─── In-Loop Conversation Compaction ────────────────────────────────────
/**
 * Truncate old tool results and large messages in the conversation BEFORE
 * each API call. `historyToConversation` only runs once at query() entry;
 * within the loop, tool results accumulate directly and must be capped
 * to prevent context overflow (DeepSeek returns HTTP 400,
 * OpenAI returns context_length_exceeded).
 *
 * Strategy: keep the last 6 messages intact (current turn chain), truncate
 * everything older to strict limits. This preserves the model's short-term
 * context while preventing 30K-char tool results from earlier turns from
 * consuming the entire context window.
 */
const COMPACT_KEEP_LAST = 6;
const COMPACT_MAX_RESULT = 1500;
const COMPACT_MAX_OLD_RESULT = 800;
function compactConversation(conv, 
/** Index from which to start compaction. Entries before this index
 *  are assumed already compacted and are skipped for truncation.
 *  Pass 0 (default) to compact the entire conversation. */
fromIndex = 0) {
    const cutoff = Math.max(0, conv.length - COMPACT_KEEP_LAST);
    // Only iterate new/changed entries (those at or after fromIndex)
    for (let i = fromIndex; i < conv.length; i++) {
        const entry = conv[i];
        if (!Array.isArray(entry.content))
            continue;
        const isOld = i < cutoff;
        const maxLen = isOld ? COMPACT_MAX_OLD_RESULT : COMPACT_MAX_RESULT;
        for (const b of entry.content) {
            if (b.type === 'tool_result' && typeof b.content === 'string' && b.content.length > maxLen) {
                b.content = b.content.slice(0, maxLen) +
                    '\n... [truncated for context]';
            }
            // Also cap any text blocks that are abnormally large
            if (b.type === 'text' && typeof b.text === 'string' && b.text.length > maxLen * 2) {
                b.text = b.text.slice(0, maxLen * 2) +
                    '\n... [truncated for context]';
            }
        }
    }
    // ── Conversation structure repair (Claude Code pattern) ──────────────
    // Validate and repair the conversation before each API call to prevent
    // protocol violations that cause HTTP 400 errors.
    repairConversationStructure(conv, fromIndex);
    // ── DeepSeek thinking-preservation guard ────────────────────────────
    // DeepSeek requires every assistant message in the conversation to
    // carry its reasoning_content when extended thinking is on. After
    // auto-compaction or aggressive repair, a surviving assistant may be
    // missing its thinking block — causing 400: "reasoning_content must
    // be passed back to the API".
    //
    // Walk the conversation and, for any assistant message whose content
    // array has zero thinking blocks, inject a minimal placeholder. This
    // satisfies the API without bloating the context window.
    validateConversationForThinking(conv, fromIndex);
}
/**
 * Ensure every assistant message in the conversation has at least one
 * thinking block (or a text/tool_use block that makes it valid without
 * thinking). If an assistant message is found with no thinking, inject a
 * minimal placeholder so DeepSeek's extended-thinking requirement is met.
 *
 * Only applies when reasoning_content is mandatory — the check is a
 * no-op for providers that don't enforce this constraint.
 */
function validateConversationForThinking(conv, 
/** Only scan entries at or after this index. Pass 0 (default) for full scan. */
fromIndex = 0) {
    for (let i = fromIndex; i < conv.length; i++) {
        const entry = conv[i];
        if (entry.role !== 'assistant')
            continue;
        if (!Array.isArray(entry.content))
            continue;
        if (entry.content.length === 0)
            continue;
        // Check if this message already has a thinking block
        const hasThinking = entry.content.some((b) => b.type === 'thinking' || b.type === 'redacted_thinking');
        if (hasThinking)
            continue;
        // Check if this message has text or tool_use (valid without thinking)
        const hasTextOrTools = entry.content.some((b) => b.type === 'text' || b.type === 'tool_use');
        if (!hasTextOrTools)
            continue; // empty-ish, will be handled elsewhere
        // Message has text/tool_use but NO thinking block. This can happen
        // after auto-compaction if the assistant message was at the compact
        // boundary. Inject a placeholder thinking block so DeepSeek accepts
        // the message.
        entry.content.unshift({
            type: 'thinking',
            thinking: '[thinking was summarized during context compaction]',
            signature: '',
        });
    }
}
/**
 * Repair conversation structure to satisfy API protocol requirements.
 *
 * Claude Code pattern: ensureToolResultPairing() in utils/messages.ts
 *
 * Rules:
 * 1. No two consecutive assistant messages
 * 2. No dangling tool_use at end of conversation
 * 3. No tool_result without preceding tool_use
 * 4. Strip internal metadata fields that shouldn't go to API
 */
function repairConversationStructure(conv, 
/** Only strip metadata on entries at or after this index. Pass 0 (default) for full scan. */
fromIndex = 0) {
    // ── Strip internal metadata from blocks (skip already-processed entries) ──
    for (let i = fromIndex; i < conv.length; i++) {
        const entry = conv[i];
        if (!Array.isArray(entry.content))
            continue;
        for (const block of entry.content) {
            // Strip 'caller' field (internal tracking metadata)
            if (block.caller !== undefined)
                delete block.caller;
            // Strip 'tool_reference' blocks (internal UI annotations)
            if (block.type === 'tool_reference') {
                block.type = 'text';
                block.text = block.text ?? '';
                delete block.tool_use_id;
            }
            // Normalize tool input: ensure all values are JSON-serializable
            if (block.type === 'tool_use' && block.input) {
                block.input = normalizeToolInput(block.input);
            }
        }
    }
    // ── Fix consecutive assistant messages (merge them) ──────────────────
    for (let i = conv.length - 1; i > 0; i--) {
        const curr = conv[i];
        const prev = conv[i - 1];
        if (curr?.role === 'assistant' &&
            prev?.role === 'assistant' &&
            Array.isArray(curr.content) &&
            Array.isArray(prev.content)) {
            // Merge current into previous
            prev.content.push(...curr.content);
            conv.splice(i, 1);
        }
    }
    // ── Remove dangling tool_use at end of conversation ──────────────────
    // The last message must not be an assistant with only tool_use blocks
    // (no text) — the API needs an assistant response after tool results.
    const last = conv[conv.length - 1];
    if (last?.role === 'assistant' &&
        Array.isArray(last.content) &&
        last.content.every((b) => b.type === 'tool_use')) {
        conv.pop();
    }
    // ── Remove empty entries ─────────────────────────────────────────────
    for (let i = conv.length - 1; i >= 0; i--) {
        const entry = conv[i];
        if (Array.isArray(entry.content) && entry.content.length === 0) {
            conv.splice(i, 1);
        }
    }
}
/**
 * Normalize tool input values to ensure JSON-serializability.
 * Strips undefined values and converts non-serializable types.
 *
 * Claude Code pattern: normalizeMessagesForAPI() in utils/messages.ts
 */
function normalizeToolInput(input) {
    if (!input || typeof input !== 'object')
        return input;
    const result = {};
    for (const [key, value] of Object.entries(input)) {
        if (value === undefined)
            continue; // Strip undefined
        if (typeof value === 'function')
            continue; // Strip functions
        if (typeof value === 'symbol') {
            result[key] = value.toString();
            continue;
        }
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            result[key] = normalizeToolInput(value);
            continue;
        }
        result[key] = value;
    }
    return result;
}
//# sourceMappingURL=query.js.map