/**
 * SkillTool — Invokes skills (bundled or disk-based) for Cray Code.
 *
 * Mirrors Claude Code's SkillTool: skills extend agent capabilities by
 * injecting specialized instructions into the conversation and restricting
 * the available tool set.
 *
 * Two execution contexts:
 * - inline:  Skill content is injected as a user message. The model sees the
 *            instructions in subsequent turns. Tools are restricted via
 *            contextModifier.
 * - fork:    A sub-agent is spawned with the skill content. It runs an
 *            independent tool loop and returns the final result.
 */
import { z } from 'zod';
import { buildTool } from '../Tool.js';
import { getBundledSkills } from '../skills/bundledSkills.js';
import { loadAllSkills } from '../skills/loadSkillsDir.js';
import { runSubAgent } from '../services/agentRunner.js';
export const SKILL_TOOL_NAME = 'skill';
const inputSchema = z.object({
    skill: z.string().describe('The name of a skill from the available-skills list. Do not guess names.'),
    args: z.string().optional().describe('Optional arguments for the skill'),
});
// ─── Args substitution ────────────────────────────────────────────────
function substituteArgs(content, args) {
    if (!args)
        return content;
    let result = content;
    result = result.replace(/\$\{ARGUMENTS\}/g, args);
    result = result.replace(/\$\{ARGS\}/g, args);
    result = result.replace(/\$@/g, args);
    // Positional arguments: $1, $2, ...
    const argParts = args.split(/\s+/);
    for (let i = 0; i < argParts.length; i++) {
        result = result.replace(new RegExp(`\\$${i + 1}\\b`, 'g'), argParts[i]);
    }
    return result;
}
// ─── Skill lookup ──────────────────────────────────────────────────────
let diskSkillsCache = null;
let diskSkillsLoadedAt = 0;
const CACHE_TTL = 30_000; // 30 second TTL for disk skill cache
async function getAllAvailableSkills(context) {
    const bundled = getBundledSkills();
    // Cache disk skills for 30s to avoid repeated filesystem reads
    if (!diskSkillsCache || Date.now() - diskSkillsLoadedAt > CACHE_TTL) {
        diskSkillsCache = await loadAllSkills(context.cwd);
        diskSkillsLoadedAt = Date.now();
    }
    const disk = diskSkillsCache;
    // Plugin skills (from .cray/plugins/<name>/skills/ + commands/)
    const { getPluginSkills, getPluginCommands } = await import('../plugins/registry.js');
    const pluginSkills = [...getPluginSkills(), ...getPluginCommands()];
    // Bundled > disk > plugin precedence
    const bundledNames = new Set(bundled.map((s) => s.name));
    const diskNames = new Set(disk.map((s) => s.name));
    return [
        ...bundled,
        ...disk.filter((s) => !bundledNames.has(s.name)),
        ...pluginSkills.filter((s) => !bundledNames.has(s.name) && !diskNames.has(s.name)),
    ];
}
// ─── SkillTool Definition ──────────────────────────────────────────────
export const SkillTool = buildTool({
    name: SKILL_TOOL_NAME,
    aliases: ['use_skill'],
    searchHint: 'skill invoke run',
    inputSchema,
    async description(input) {
        return `Execute skill: ${input.skill}`;
    },
    userFacingName(_input) {
        return '';
    },
    isReadOnly() {
        return false; // Skills can modify state (fork context)
    },
    isConcurrencySafe() {
        return false; // Only one skill should run at a time
    },
    isTransparentWrapper() {
        return true; // Skills inject content, don't show as tool calls
    },
    async call(input, context) {
        const skillName = input.skill.trim().replace(/^\//, '');
        // Find the skill
        const allSkills = await getAllAvailableSkills(context);
        const skill = allSkills.find((s) => s.name === skillName);
        if (!skill) {
            const available = allSkills.map((s) => s.name).join(', ');
            return {
                data: { success: false, skillName, context: 'not_found' },
                content: `Unknown skill: "${skillName}". Available skills: ${available || 'none'}`,
                isError: true,
                title: `Skill: ${skillName} (not found)`,
            };
        }
        const isFork = skill.context === 'fork';
        const skillContent = skill.content ?? '';
        // Substitute args into the skill content
        const finalContent = substituteArgs(skillContent, input.args);
        // ─── Fork execution ────────────────────────────────────────
        if (isFork) {
            try {
                const agentType = `skill-${skillName}`;
                const messages = await runSubAgent({
                    description: `Running skill: ${skillName}`,
                    prompt: finalContent || `Execute the '${skillName}' skill.`,
                    agentType: 'general-purpose',
                    model: skill.model,
                    context: {
                        ...context,
                        // Restrict tools for the sub-agent
                        permissionContext: {
                            ...context.permissionContext,
                            // Apply skill's allowedTools as the sub-agent's tool pool
                        },
                    },
                    background: false,
                });
                const textResponse = messages
                    .filter((m) => m.role === 'assistant')
                    .flatMap((m) => m.content)
                    .filter((c) => c.type === 'text')
                    .map((c) => c.text)
                    .join('\n');
                const truncated = textResponse.length > 100_000;
                const output = truncated
                    ? textResponse.slice(0, 100_000) + '\n... [truncated]'
                    : textResponse;
                return {
                    data: { success: true, skillName, context: 'fork', result: output },
                    content: `Skill "${skillName}" completed (forked execution).\n\n${output}`,
                    truncated,
                    title: `Skill (fork): ${skillName}`,
                };
            }
            catch (err) {
                return {
                    data: { success: false, skillName, context: 'fork' },
                    content: `Skill "${skillName}" fork failed: ${err.message}`,
                    isError: true,
                    title: `Skill Error: ${skillName}`,
                };
            }
        }
        // ─── Inline execution ──────────────────────────────────────
        // Inject skill content as newMessages so the model follows the instructions.
        const newMessages = [];
        if (finalContent) {
            newMessages.push({
                role: 'user',
                id: `skill-${skillName}-${Date.now()}`,
                timestamp: Date.now(),
                content: [
                    { type: 'text', text: finalContent }
                ],
            });
        }
        return {
            data: { success: true, skillName, context: 'inline' },
            content: `Launching skill: ${skillName}`,
            newMessages,
            // ─── contextModifier: restrict tools if skill specifies allowedTools ──
            contextModifier(ctx) {
                let modified = ctx;
                if (skill.allowedTools && skill.allowedTools.length > 0) {
                    const allowedSet = new Set(skill.allowedTools);
                    // All known Cray Code built-in tool names
                    const allBuiltinToolNames = [
                        'read', 'write', 'edit', 'bash', 'glob', 'grep',
                        'web_fetch', 'web_search', 'skill', 'agent', 'task',
                        'todo_write', 'ask_user_question',
                        'enter_plan_mode', 'exit_plan_mode',
                        'notebook_read', 'notebook_edit',
                    ];
                    const allowRules = [...modified.permissionContext.alwaysAllowRules];
                    const denyRules = [...modified.permissionContext.alwaysDenyRules];
                    for (const toolName of allBuiltinToolNames) {
                        if (allowedSet.has(toolName)) {
                            if (!allowRules.some((r) => r.toolName === toolName)) {
                                allowRules.push({ toolName, behavior: 'allow', source: 'session' });
                            }
                        }
                        else {
                            if (!denyRules.some((r) => r.toolName === toolName)) {
                                denyRules.push({ toolName, behavior: 'deny', source: 'session' });
                            }
                        }
                    }
                    modified = {
                        ...modified,
                        permissionContext: {
                            ...modified.permissionContext,
                            alwaysAllowRules: allowRules,
                            alwaysDenyRules: denyRules,
                        },
                    };
                }
                // Apply model override if specified
                if (skill.model) {
                    modified = {
                        ...modified,
                        modelConfig: {
                            ...modified.modelConfig,
                            model: skill.model,
                        },
                    };
                }
                return modified;
            },
            title: `Skill (inline): ${skillName}`,
        };
    },
    renderToolUseMessage(input) {
        return `Using skill: ${input.skill}`;
    },
    async prompt(options) {
        // List available skills to guide the model
        const bundled = getBundledSkills();
        // Try to load disk skills (with best-effort caching)
        let disk = [];
        try {
            const { loadAllSkills } = await import('../skills/loadSkillsDir.js');
            disk = await loadAllSkills(process.cwd());
        }
        catch { /* non-fatal */ }
        const parts = [
            '- SkillTool (SKILL): Execute a skill by name. Skills provide specialized capabilities and domain',
            '  knowledge. When users reference a "slash command" or "/<name>", invoke the matching skill.',
            '  IMPORTANT: Invoke a matching skill even for a 1% chance it applies. NEVER guess or invent',
            '  skill names. Available skills:',
        ];
        for (const s of bundled) {
            const when = s.whenToUse ? ` (Use when: ${s.whenToUse})` : '';
            parts.push(`    /${s.name} — ${s.description}${when}`);
        }
        for (const s of disk) {
            parts.push(`    /${s.name} — ${s.description} [disk]`);
        }
        return parts.join('\n');
    },
});
//# sourceMappingURL=SkillTool.js.map