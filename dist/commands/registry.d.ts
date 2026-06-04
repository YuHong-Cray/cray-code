/**
 * Full Slash Command System for Cray Code — mirrors Claude Code's command set.
 *
 * Commands: /help /model /clear /config /status /setup /plan /review
 *           /init /compact /cost /memory /mcp /skills /plugin /idea
 *           /add-dir /permission /doctor /theme /terminal-setup /commit
 *           /pr-comments /resume /upgrade /exit
 */
export interface Command {
    name: string;
    description: string;
    aliases?: string[];
    category: 'session' | 'tools' | 'config' | 'help' | 'mcp' | 'skills' | 'plugins' | 'memory' | 'ide';
    execute(args: string[], context: CommandContext): Promise<CommandResult>;
    userInvocable?: boolean;
    modelInvocable?: boolean;
    argumentHint?: string;
}
export interface CommandContext {
    cwd: string;
    settings: Record<string, unknown>;
    logDebug(msg: string): void;
}
export interface CommandResult {
    success: boolean;
    message: string;
    data?: unknown;
}
export declare function registerCommand(cmd: Command): void;
export declare function getCommand(name: string): Command | undefined;
export declare function getAllCommands(): Command[];
//# sourceMappingURL=registry.d.ts.map