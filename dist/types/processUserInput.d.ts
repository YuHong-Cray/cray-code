/**
 * processUserInput.ts — Type for user input processing context.
 *
 * Mirrors Claude Code's ProcessUserInputContext — the context
 * available during /btw side question invocation.
 */
import type { ToolUseContext } from '../Tool.js';
import type { Message } from './message.js';
export interface ProcessUserInputContext {
    messages: Message[];
    options: {
        tools: any[];
        mainLoopModel: string;
        mcpClients: Map<string, any>;
    };
    toolUseContext: ToolUseContext;
}
//# sourceMappingURL=processUserInput.d.ts.map