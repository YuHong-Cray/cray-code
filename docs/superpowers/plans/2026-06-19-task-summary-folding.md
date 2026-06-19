# TaskSummary Folding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fold the previous query's TaskSummary into a collapsed static row with a separator and the new user input when the next query starts.

**Architecture:** Single-file change to ReplScreen.tsx. In `sendMessage`, before overwriting `toolOutputNodesRef.current`, capture `taskSummaryRef.current` as a dimmed summary line. Prepend the folded summary + separator to the user input line in the new `toolOutputNodes` array.

**Tech Stack:** React + Ink (terminal UI), TypeScript

---

### Task 1: Fold TaskSummary on new query

**Files:**
- Modify: `src/screens/ReplScreen.tsx` (lines 631-639)

**Overview:** Replace the current block that resets `toolOutputNodesRef.current` with one that:
1. Captures the previous taskSummary before clearing it
2. Builds a nodes array with: folded-summary line + separator (if previous summary exists) + user input
3. Sets `toolOutputNodesRef.current` to this array

- [ ] **Step 1: Update `sendMessage` to fold previous TaskSummary**

Change the tool output reset section in `sendMessage` (around L631-639).

**Old code (L631-639):**
```typescript
    // ── Clear accumulated output from previous query ────────────────
    // Prevents old tool output lines, completion markers, and task
    // summaries from leaking into the new query's display.
    const userDisplayText = typeof userInput === 'string' ? userInput : '[complex message]';
    querySeqRef.current++;
    toolOutputNodesRef.current = [
      <Box key={`user-q-${Date.now()}`} marginLeft={2} marginBottom={1}>
        <Box minWidth={2}><Text color="#A29BFE">{BLACK_CIRCLE}</Text></Box>
        <Text bold color="#A29BFE" wrap="wrap">{userDisplayText}</Text>
      </Box>,
    ];
    setToolOutputCount(1);
    taskSummaryRef.current = null;
```

**New code:**
```typescript
    // ── Clear accumulated output from previous query ────────────────
    // Fold the previous query's TaskSummary into a collapsed static row
    // with a separator and the new user input line.
    const userDisplayText = typeof userInput === 'string' ? userInput : '[complex message]';
    querySeqRef.current++;

    const newNodes: React.ReactNode[] = [];
    const prevSummary = taskSummaryRef.current;
    if (prevSummary) {
      const desc = prevSummary.description || 'Task Complete';
      const duration = prevSummary.duration ? `  (${prevSummary.duration})` : '';
      newNodes.push(
        <Box key={`prev-ts-${Date.now()}`} marginLeft={2} marginBottom={1}>
          <Box minWidth={2}><Text color={CRAY_THEME.success}>{BLACK_CIRCLE}</Text></Box>
          <Text dimColor italic wrap="wrap">{desc}{duration}</Text>
        </Box>,
      );
      newNodes.push(
        <Box key={`sep-${Date.now()}`} marginLeft={2} marginBottom={1}>
          <Text dimColor>{'─'.repeat(Math.max(4, contentWidth))}</Text>
        </Box>,
      );
    }
    newNodes.push(
      <Box key={`user-q-${Date.now()}`} marginLeft={2} marginBottom={1}>
        <Box minWidth={2}><Text color="#A29BFE">{BLACK_CIRCLE}</Text></Box>
        <Text bold color="#A29BFE" wrap="wrap">{userDisplayText}</Text>
      </Box>,
    );
    toolOutputNodesRef.current = newNodes;
    setToolOutputCount(newNodes.length);
    taskSummaryRef.current = null;
```

- [ ] **Step 2: Build TypeScript**

```bash
cd d:\VSCODE\cray_code && npx tsc --noEmit --pretty
```

Expected: No type errors. (Note: `contentWidth` is already in scope at line 210. `CRAY_THEME` is imported at line 41. All checked.)

- [ ] **Step 3: Run the app and verify behavior**

```bash
cd d:\VSCODE\cray_code && node dist/index.js
```

Expected:
1. First query: no folding (no previous summary), user input shown as before
2. First query completes: TaskSummary rendered in dynamic area
3. Second query starts: previous TaskSummary becomes a single dimmed line + separator + new user input in Static zone
4. Dynamic area is clean (no TaskSummary), ready for streaming new response

- [ ] **Step 4: Verify edge cases**

- **`/clear`**: clears both `toolOutputNodesRef.current` and `taskSummaryRef.current` — next query has no fold (correct)
- **`/compact`**: doesn't go through `sendMessage`, no folding (correct)
- **Cancelled query**: `toolOutputNodesRef.current` still has old content; next successful query will fold whatever summary exists (correct — if user cancels mid-stream, no `done` event fires, so `taskSummaryRef.current` stays null)

- [ ] **Step 5: Commit**

```bash
cd d:\VSCODE\cray_code
git add src/screens/ReplScreen.tsx docs/superpowers/plans/2026-06-19-task-summary-folding.md
git commit -m "feat: fold previous TaskSummary into collapsed static row on new query"
```
