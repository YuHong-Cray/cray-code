# Cray Code Core Fixes — Design Document

## Overview

Fix three critical issues in Cray Code after studying Claude Code's source architecture:

1. **Long task ghosting** — message duplication between query turns
2. **Context-aware task decomposition** — plan mode + TodoWrite enforcement
3. **MCP/Skill invocation** — real JSON-RPC protocol and proper tool wiring

---

## Section 1: Ghosting Fix (Engine-Level)

### Root Cause

In `sendMessage()` (`src/screens/ReplScreen.tsx`), the current user message is:
1. Pushed to `messagesRef.current` as a displayed message
2. Then `ctx.messages = [...messagesRef.current]` includes it in context
3. `queryStream()` calls `historyToConversation(ctx.messages, prompt)` — which processes all of `ctx.messages` AND appends `prompt` as a **second** user message

Every query doubles the user's message in the conversation sent to the LLM.

### Changes

#### 1a. `historyToConversation()` dedup (`src/queryStream.ts`)

Before appending `newPrompt`, check if the last message in the assembled conversation is already a user message with the same text content. If so, skip the append.

**Logic:**
```typescript
const lastMsg = conversation[conversation.length - 1];
const isDuplicate = lastMsg?.role === 'user' 
  && typeof lastMsg.content === 'string' 
  && lastMsg.content === newPrompt;
if (!isDuplicate) {
  conversation.push({ role: 'user', content: newPrompt });
}
```

#### 1b. `sendMessage()` context fix (`src/screens/ReplScreen.tsx`)

Don't include the current user message in `ctx.messages` before querying — let `prompt` be the single source. This also applies to `query.ts` for consistency.

**Before:** `ctx.messages = [...messagesRef.current];`
**After:** `ctx.messages = messagesRef.current.slice(0, -1);`

#### 1c. Auto-compaction after query (`src/queryStream.ts`)

When returning a 'done' event, check total message count. If `ctx.messages.length > 50` (or estimated tokens > 36K), auto-trigger compaction.

- **Turn-based compaction**: every 8 turns, compact the first half of conversation into a summary
- **End-of-query compaction**: if messages > 40, keep last 10 turns and summarize the rest
- **Compaction format**: `[CONTEXT COMPACTED] Summary of earlier turns...` with explicit instruction to NOT re-execute tools

#### 1d. Consistency fix in `query.ts`

Apply the same `historyToConversation` dedup fix to `src/query.ts` for non-streaming queries (sub-agents use this path).

### Files Changed

| File | Change |
|------|--------|
| `src/queryStream.ts` | historyToConversation dedup, auto-compaction after done |
| `src/query.ts` | historyToConversation dedup |
| `src/screens/ReplScreen.tsx` | ctx.messages = slice(0, -1); |

---

## Section 2: Lightweight MCP Protocol

### Current State

- `callTool()` returns `"MCP tool execution placeholder - implement MCP SDK integration"` — **non-functional**
- MCP connections spawn processes but never exchange JSON-RPC messages
- `@modelcontextprotocol/sdk` is in `package.json` but unused
- Multiple transport types defined (stdio, sse, ws) but none actually work

### Architecture

New file `src/services/mcp/protocol.ts` — `MCPConnection` class:

```
MCPConnection
├── Transport: stdio (readline from stdout, write to stdin)
├── State machine: disconnected → connecting → connected → failed
├── Pending requests: Map<requestId, {resolve, reject, timeout}>
├── Lifecycle:
│   1. initialize() → send "initialize" with protocol version & client info
│   2. Wait for "initialized" notification from server
│   3. listTools() → "tools/list" → return ToolInfo[]
│   4. callTool(name, args) → "tools/call" → return result
│   5. disconnect() → close transport + cleanup
└── Error handling: 30s request timeout, reconnect on failure, error counter
```

### JSON-RPC 2.0 Protocol

**Message format** — one JSON object per line (newline-delimited JSON):

```typescript
// Request
{ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} }

// Response
{ "jsonrpc": "2.0", "id": 1, "result": { "tools": [...] } }

// Notification (no id)
{ "jsonrpc": "2.0", "method": "notifications/initialized" }

// Error
{ "jsonrpc": "2.0", "id": 1, "error": { "code": -32601, "message": "Method not found" } }
```

### Implementation Details

#### Send Request with Timeout

```typescript
async sendRequest(method: string, params: any): Promise<any> {
  const id = ++this.requestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      this.pending.delete(id);
      reject(new Error(`MCP request ${method} timed out after 30s`));
    }, 30_000);
    this.pending.set(id, { resolve, reject, timer });
    this.writeLine(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
}
```

#### Read Response via Readline

```typescript
const rl = readline.createInterface({ input: this.process.stdout });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id && this.pending.has(msg.id)) {
    const { resolve, reject, timer } = this.pending.get(msg.id)!;
    clearTimeout(timer);
    this.pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message));
    else resolve(msg.result);
  }
});
```

#### Tool Discovery

After `initialize` completes, call `tools/list` and wrap each result:

```typescript
async discoverTools(): Promise<void> {
  const result = await this.sendRequest('tools/list', {});
  for (const tool of result.tools) {
    wrapMCPTool(this.name, tool.name, tool.description, tool.inputSchema);
  }
}
```

### Connection Manager Rewrite (`src/services/mcp/manager.ts`)

Replace the current `createServerConnection()` factory with:

1. **Stdio connection**: create `MCPConnection` → `connection.initialize()` → `connection.discoverTools()`
2. **SSE connection**: fetch-based SSE reader (future — mark as todo)
3. **Reconnection**: on failure, retry up to 3 times with exponential backoff (1s → 2s → 4s)
4. **Error tracking**: count consecutive errors, after 3 mark as `failed`
5. **Graceful degradation**: a failed MCP server doesn't prevent the rest from working

### Tool Execution Flow

```
LLM calls tool "mcp__server__toolname"
  → MCPTool.call() calls server.callTool(name, args)
    → MCPConnection.sendRequest("tools/call", {name, arguments: args})
      → Write JSON to stdin → Read JSON from stdout → Return result
```

### Files Changed

| File | Change |
|------|--------|
| `src/services/mcp/protocol.ts` | **NEW** — MCPConnection class |
| `src/services/mcp/manager.ts` | Rewrite connection factory to use MCPConnection |
| `src/services/mcp/types.ts` | Add JSON-RPC types, remove dead code |
| `src/tools/MCPTool.ts` | Remove placeholder, use real result |

---

## Section 3: Full Plan Mode + Task Decomposition

### Current State

- `EnterPlanModeTool` / `ExitPlanModeTool` are stubs that log messages and do nothing
- `TodoWriteTool` has a good prompt but no enforcement mechanism
- Memory is loaded statically, not dynamically injected based on task

### 3a. AppState Changes (`src/state/AppState.ts`)

Add fields:
```typescript
export interface AppState {
  // ...existing fields
  planMode: boolean;          // true when in plan mode
  currentPlan: string | null; // the plan text
  planFilePath: string | null; // where it was saved
}
```

### 3b. Plan Mode System Prompt (`src/context.ts`)

Add a new section that activates when `planMode` is true:

```
─── PLAN MODE ───
You are in PLAN MODE. In this mode:
1. DO NOT modify files, run code, or execute tools with side effects
2. Only explore: read files, search code, use web search
3. Design the architecture and break down into implementation steps
4. When ready, present the plan using ExitPlanMode
5. The user must approve the plan before implementation begins
```

Normal mode gets an enhanced task management section:

```
─── TASK MANAGEMENT ───
Before starting any task with 3+ distinct steps:
1. CREATE a TodoWrite with the full list of steps
2. Mark ONE task in_progress before starting
3. Mark completed immediately after finishing
4. Keep only ONE task active at a time

For complex tasks (unfamiliar area, many files affected, architecture decisions):
→ Use EnterPlanMode to design an approach first
```

### 3c. EnterPlanModeTool Rewrite (`src/tools/PlanTools.ts`)

```typescript
async call(input, context) {
  // Set planMode in app state — triggers system prompt change
  setAppState(prev => ({ ...prev, planMode: true }));
  
  return {
    content: 'Plan mode activated. Explore and design your approach. Use ExitPlanMode when ready to present the plan for approval.',
    contextModifier(ctx) {
      // force-read from AppState for system prompt injection
      return { ...ctx };
    },
    title: 'Plan Mode: Active',
  };
}
```

The query loop checks `AppState.planMode` before each turn. If true, it:
- Injects the plan-mode system prompt
- Strips write/execute tools from the tool pool
- Adds "plan-mode active" header

### 3d. ExitPlanModeTool Rewrite

```typescript
async call(input: { plan: string }, context) {
  const planDir = join(context.cwd, '.cray', 'plans');
  mkdirSync(planDir, { recursive: true });
  const planPath = join(planDir, `plan-${Date.now()}.md`);
  writeFileSync(planPath, input.plan, 'utf-8');
  
  setAppState(prev => ({
    ...prev,
    planMode: false,
    currentPlan: input.plan,
    planFilePath: planPath,
  }));
  
  return {
    content: `Plan saved to ${planPath}.\n\n${input.plan}`,
    title: 'Plan: Ready for Approval',
  };
}
```

### 3e. Query Loop Changes (`src/queryStream.ts`)

Before each API call:
```typescript
const state = getAppState?.();
if (state?.planMode) {
  // Inject plan mode instructions into system prompt
  // Filter out write/execute tools from providerTools
  providerTools = providerTools.filter(t => 
    !['write', 'edit', 'bash', 'agent', 'skill'].includes(t.name)
  );
}
```

### 3f. Plan Index

Plans saved to `.cray/plans/plan-<timestamp>.md`. A `.cray/plans/INDEX.md` can be generated to list recent plans for reference.

### Files Changed

| File | Change |
|------|--------|
| `src/state/AppState.ts` | Add planMode, currentPlan, planFilePath |
| `src/context.ts` | Add plan mode + enhanced task management system prompts |
| `src/tools/PlanTools.ts` | Full rewrite of Enter/Exit plan mode |
| `src/queryStream.ts` | Check planMode, filter tools, inject prompt |
| `src/screens/ReplScreen.tsx` | Add plan mode visual indicator |

---

## Implementation Order

1. **Ghosting fix** (highest impact, smallest change) — do first
2. **MCP protocol** (functional fix for broken feature) — do second
3. **Plan mode + task decomposition** (behavioral improvement) — do third

Each section can be tested independently before moving to the next.

---

## Future Considerations

- Skills system: proper tool restriction enforcement in query loop (currently only `contextModifier` — doesn't persist across turns)
- Memory relevance: Claude Code uses `startRelevantMemoryPrefetch()` to load memories by task keyword; Cray Code loads all memories statically
- Sub-agent plan mode: allow sub-agents to also enter plan mode
- Plan templates: pre-defined plan structures for common task types
