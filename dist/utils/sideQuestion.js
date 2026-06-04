/**
 * sideQuestion.ts — Side Question ("/btw") feature.
 *
 * Allows users to ask quick questions during an active conversation
 * without interrupting the main agent. Uses a forked agent with
 * shared prompt cache for fast, context-aware answers.
 */
import { createUserMessage, extractTextContent } from './messages.js';
import { runForkedAgent } from './forkedAgent.js';
// Pattern to detect "/btw" at start of input (case-insensitive)
const BTW_PATTERN = /^\/btw\b/gi;
// ─── Trigger detection ───────────────────────────────────────────────
export function findBtwTriggerPositions(text) {
    const positions = [];
    const matches = text.matchAll(BTW_PATTERN);
    for (const match of matches) {
        if (match.index !== undefined) {
            positions.push({
                word: match[0],
                start: match.index,
                end: match.index + match[0].length,
            });
        }
    }
    return positions;
}
export function isBtwInput(text) {
    return BTW_PATTERN.test(text.trimStart());
}
export function extractBtwQuestion(text) {
    return text.replace(BTW_PATTERN, '').trim();
}
// ─── Side question execution ─────────────────────────────────────────
/**
 * Run a side question using a forked agent.
 * Shares the parent's prompt context, blocks all tools, caps at 1 turn.
 */
export async function runSideQuestion({ question, cacheSafeParams, }) {
    // Wrap the question with instructions to answer without tools
    const wrappedQuestion = [
        '<system-reminder>',
        'This is a side question from the user. Answer quickly and concisely.',
        '',
        'CONSTRAINTS:',
        '- You may use web_search and web_fetch tools to look up information if needed',
        '- You MAY NOT use file tools (read, write, edit), bash, or agent tools',
        '- This is a one-off response — keep it short and focused',
        '- NEVER say things like "Let me try..." or "Let me check..." — just answer directly',
        '- If you cannot find the answer with the allowed tools, say so directly',
        '</system-reminder>',
        '',
        question,
    ].join('\n');
    const agentResult = await runForkedAgent({
        promptMessages: [createUserMessage({ content: wrappedQuestion })],
        cacheSafeParams,
        canUseTool: async (toolName) => {
            // Allow web_search and web_fetch, deny everything else
            if (toolName === 'web_search' || toolName === 'web_fetch') {
                return { behavior: 'allow' };
            }
            return {
                behavior: 'deny',
                message: 'Side questions can only use web_search and web_fetch tools',
            };
        },
        forkLabel: 'side_question',
        maxTurns: 1,
        skipCacheWrite: true,
    });
    return {
        response: extractSideQuestionResponse(agentResult.messages),
        usage: agentResult.totalUsage,
    };
}
// ─── Response extraction ─────────────────────────────────────────────
function extractSideQuestionResponse(messages) {
    const assistantBlocks = messages.flatMap((m) => m.role === 'assistant' ? m.content : []);
    if (assistantBlocks.length > 0) {
        const text = extractTextContent(assistantBlocks).trim();
        if (text)
            return text;
    }
    return null;
}
//# sourceMappingURL=sideQuestion.js.map