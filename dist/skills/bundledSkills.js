/**
 * Bundled Skills System for Cray Code.
 *
 * Skills extend agent capabilities with specialized knowledge and instructions.
 * They can restrict tool access, set preferred models, and provide reference files.
 *
 * Two types:
 * - Bundled skills: compiled into the framework (defined here)
 * - Disk-based skills: loaded from .cray/skills/ directories at runtime
 */
// ─── Bundled Skill Registry ──────────────────────────────────────────────
const bundledSkills = new Map();
/** Register a bundled skill */
export function registerBundledSkill(skill) {
    bundledSkills.set(skill.name, skill);
}
/** Get all registered bundled skills */
export function getBundledSkills() {
    return [...bundledSkills.values()];
}
/** Get a specific bundled skill by name */
export function getBundledSkill(name) {
    return bundledSkills.get(name);
}
// ─── Built-in Skills ────────────────────────────────────────────────────
//
// Each skill below follows Claude Code's pattern: a full SKILL.md-like body
// that gets injected into the conversation when the model invokes SkillTool.
registerBundledSkill({
    name: 'code-review',
    description: 'Review code for bugs, logic errors, security vulnerabilities, and code quality issues.',
    whenToUse: 'When asked to review code, check PRs, or audit code quality.',
    allowedTools: ['read', 'glob', 'grep'],
    context: 'inline',
    source: 'bundled',
    content: `# Code Review Skill

## When to Use
Invoke this skill when the user asks you to review code, audit code quality, or check for bugs.

## Instructions

When performing a code review, focus on these categories in order of priority:

1. **Correctness bugs** — logic errors, off-by-one, null/undefined access, race conditions
2. **Security vulnerabilities** — injection attacks, XSS, CSRF, insecure crypto, exposed secrets
3. **Logic & design issues** — dead code, incorrect abstractions, error handling gaps
4. **Code quality** — readability, naming, comments, unnecessary complexity

For each finding, report:
- Severity (critical / high / medium / low)
- File path and line range
- What the issue is
- Why it matters
- Suggested fix

Only report findings that truly matter. Skip style nitpicks that don't affect correctness or maintainability.
`,
});
registerBundledSkill({
    name: 'brainstorming',
    description: 'Brainstorm ideas and design approaches before implementation.',
    whenToUse: 'When planning new features, designing architecture, or exploring alternative approaches.',
    allowedTools: ['read', 'glob', 'grep', 'web_search'],
    context: 'inline',
    source: 'bundled',
    content: `# Brainstorming Skill

## When to Use
Invoke this skill when the user asks you to brainstorm, design, or explore approaches before writing code.

## Instructions

1. **Understand the problem** — restate what the user wants in your own words
2. **Explore the codebase** — use read/glob/grep to understand existing patterns and constraints
3. **Generate 2-3 alternatives** — for each, cover:
   - Approach description (2-3 sentences)
   - Key files that would change
   - Pros and cons (trade-offs)
   - Estimated complexity
4. **Recommend one approach** — explain why it's the best fit

Do NOT start implementing. Stay in exploration mode. The user will
give a clear signal when they are ready to proceed to implementation.
`,
});
registerBundledSkill({
    name: 'debugging',
    description: 'Systematic debugging approach: reproduce, isolate, fix, verify.',
    whenToUse: 'When fixing bugs, investigating errors, or troubleshooting unexpected behavior.',
    allowedTools: ['read', 'bash', 'edit', 'write', 'glob', 'grep'],
    context: 'fork',
    source: 'bundled',
    content: `# Systematic Debugging Skill

## When to Use
Invoke this skill when the user reports a bug, an error, or unexpected behavior.

## Instructions

You are a debugging specialist. Follow this systematic process:

1. **Reproduce** — understand exactly what triggers the bug. If possible, run the failing command or test.
2. **Isolate** — read relevant code, add diagnostic logging, narrow down the cause.
3. **Form hypotheses** — list possible root causes ranked by likelihood.
4. **Test each hypothesis** — use bash to run tests, add temporary logs, or inspect state.
5. **Fix** — once the root cause is confirmed, make the minimal fix.
6. **Verify** — run the original reproducer to confirm the fix works.
7. **Regression check** — run related tests to make sure nothing else broke.

Report your findings at each step. Do NOT skip to the fix without
confirming the root cause first.
`,
});
registerBundledSkill({
    name: 'test-driven-development',
    description: 'Write tests first, then implement to make them pass.',
    whenToUse: 'When implementing new features or fixing bugs where tests should be written first.',
    allowedTools: ['read', 'write', 'edit', 'bash', 'glob', 'grep'],
    context: 'fork',
    source: 'bundled',
    content: `# Test-Driven Development Skill

## When to Use
Invoke this skill when the user asks for TDD, writing tests, or implementing features with test coverage.

## Instructions

Follow the TDD cycle strictly:

1. **Write a failing test** — add the simplest test that captures the desired behavior
2. **Run the test** — confirm it FAILS (red)
3. **Write minimal code** — implement just enough to make the test pass (green)
4. **Refactor** — clean up both test and production code while tests stay green
5. **Repeat** — go back to step 1 for the next behavior

Key rules:
- Never write production code without a failing test first
- Keep each test focused on one behavior
- Tests should be readable — name them after what they verify
- If you're unsure what to test, ask the user for clarification
`,
});
registerBundledSkill({
    name: 'frontend-design',
    description: 'Design and implement frontend UI components with best practices.',
    whenToUse: 'When building UI components, styling pages, or implementing visual designs.',
    allowedTools: ['read', 'write', 'edit', 'glob', 'grep', 'web_fetch', 'web_search'],
    context: 'fork',
    source: 'bundled',
    content: `# Frontend Design Skill

## When to Use
Invoke this skill when building or modifying UI components, pages, or visual elements.

## Instructions

Design and implement frontend features following these principles:

1. **Understand the existing design system** — read existing components, CSS/Tailwind config, theme files
2. **Consistency first** — reuse existing patterns, spacing, colors, and typography
3. **Accessibility** — ensure keyboard navigation, screen reader support, and proper ARIA labels
4. **Responsive** — handle mobile, tablet, and desktop breakpoints
5. **Performance** — avoid unnecessary re-renders, lazy load where appropriate
6. **Testing** — add component tests for key interactions

Before implementing:
- Check if there's an existing component that can be extended
- Confirm the state management pattern (local state, context, store)
- Verify the design with the user if visually ambiguous
`,
});
registerBundledSkill({
    name: 'writing-plans',
    description: 'Write detailed implementation plans with architectural decisions.',
    whenToUse: 'Before implementing complex features that require planning.',
    allowedTools: ['read', 'glob', 'grep', 'web_search'],
    context: 'inline',
    source: 'bundled',
    content: `# Writing Plans Skill

## When to Use
Invoke this skill when the user asks you to plan an implementation before coding.

## Instructions

Produce a structured implementation plan:

1. **Goal** — one sentence describing what we're building
2. **Files to create/modify** — sorted by dependency order
3. **Architecture decisions** — patterns, libraries, data flow
4. **Step-by-step sequence** — numbered steps, each checkable
5. **Risks & edge cases** — what could go wrong
6. **Test plan** — how to verify the implementation works

Be specific. Use actual file paths. Reference existing patterns in the codebase.
The user should be able to hand this plan to another developer (or a fork agent) to execute.
`,
});
registerBundledSkill({
    name: 'executing-plans',
    description: 'Execute approved implementation plans step by step.',
    whenToUse: 'When an approved implementation plan needs to be executed systematically.',
    allowedTools: ['read', 'write', 'edit', 'bash', 'glob', 'grep'],
    context: 'fork',
    source: 'bundled',
    content: `# Executing Plans Skill

## When to Use
Invoke this skill when executing an approved implementation plan step by step.

## Instructions

You are an implementation specialist executing an approved plan:

1. **Read the plan** in full before starting
2. **Work through steps sequentially** — do NOT skip ahead
3. **Complete each step fully** before moving to the next
4. **Verify after each step** — run tests, check lint, confirm the change works
5. **Flag blockers immediately** — if something prevents progress, report it
6. **Track progress** — mark each step done as you complete it

Do NOT deviate from the plan unless you explicitly flag it and get approval.
`,
});
registerBundledSkill({
    name: 'systematic-debugging',
    description: 'Methodical debugging: gather symptoms, form hypotheses, test systematically.',
    whenToUse: 'When debugging complex issues that require a structured approach.',
    allowedTools: ['read', 'bash', 'edit', 'glob', 'grep', 'web_search'],
    context: 'fork',
    source: 'bundled',
    content: `# Systematic Debugging Skill

## When to Use
Invoke this skill for methodical debugging of complex issues.

## Instructions

1. **Gather symptoms** — read error logs, reproduce the issue, note exact behavior
2. **Map the code path** — trace the execution flow through affected files
3. **Form hypotheses** — list at least 2 possible root causes
4. **Design diagnostic tests** — for each hypothesis, what would prove it right or wrong
5. **Execute diagnostics** — run the tests, add logging, inspect state
6. **Identify root cause** — confirm which hypothesis is correct
7. **Fix and verify** — apply the minimal fix and confirm it resolves the issue

Document each step so the user can follow your reasoning.
`,
});
registerBundledSkill({
    name: 'verification-before-completion',
    description: 'Verify changes work correctly before reporting completion.',
    whenToUse: 'After implementing changes, before reporting the task as complete.',
    allowedTools: ['read', 'bash', 'glob', 'grep'],
    context: 'inline',
    source: 'bundled',
    content: `# Verification Before Completion Skill

## When to Use
Invoke this skill after making code changes, before telling the user the task is done.

## Instructions

Before reporting a task as complete, verify:

1. **Tests pass** — run relevant test suites (unit, integration, e2e if applicable)
2. **Build succeeds** — the project compiles without errors
3. **No regressions** — check that existing functionality still works
4. **Edge cases** — test at least 2 edge cases for the change
5. **Manual check** — if it's a UI change, verify visually; if it's a CLI change, run the command

If any check fails, fix the issue before reporting completion.
Report what you verified and the results.
`,
});
//# sourceMappingURL=bundledSkills.js.map