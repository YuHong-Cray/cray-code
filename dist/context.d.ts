import type { ToolUseContext } from './Tool.js';
export interface BuildContextInput {
    cwd: string;
    projectRoot?: string;
    settings?: {
        model?: string;
        provider?: string;
        apiKey?: string;
        baseUrl?: string;
        permissionMode?: string;
        maxTurns?: number;
        verbose?: boolean;
        [key: string]: unknown;
    };
}
export declare function buildContext(input: BuildContextInput): Promise<ToolUseContext>;
//# sourceMappingURL=context.d.ts.map