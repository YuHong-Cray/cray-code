/**
 * sideQuestion.ts — Side Question ("/btw") feature.
 *
 * Allows users to ask quick questions during an active conversation
 * without interrupting the main agent. Uses a forked agent with
 * shared prompt cache for fast, context-aware answers.
 */
import type { TokenUsage } from '../types/message.js';
import { type CacheSafeParams } from './forkedAgent.js';
export declare function findBtwTriggerPositions(text: string): Array<{
    word: string;
    start: number;
    end: number;
}>;
export declare function isBtwInput(text: string): boolean;
export declare function extractBtwQuestion(text: string): string;
export interface SideQuestionResult {
    response: string | null;
    usage: TokenUsage;
}
/**
 * Run a side question using a forked agent.
 * Shares the parent's prompt context, blocks all tools, caps at 1 turn.
 */
export declare function runSideQuestion({ question, cacheSafeParams, }: {
    question: string;
    cacheSafeParams: CacheSafeParams;
}): Promise<SideQuestionResult>;
//# sourceMappingURL=sideQuestion.d.ts.map