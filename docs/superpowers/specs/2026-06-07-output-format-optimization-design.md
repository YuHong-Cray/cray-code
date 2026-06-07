# Cray Code 输出格式优化设计

## 概述

借鉴 Claude Code 的输出格式风格，全面优化 Cray Code 在任务执行过程中的信息展示，提升可读性和结构化程度。

## 核心差距

| # | 差距 | Claude Code | Cray Code (当前) |
|---|------|-------------|------------------|
| 1 | 文件 diff | 统一格式 diff (+N -M), 行号, 颜色 | 无 diff, 仅显示工具名 |
| 2 | 思考摘要 | "Thought for 29s, searched 3 patterns" | 仅 "∴ Thinking X tokens" |
| 3 | 任务总结 | 结构化表格 + emoji 分区 | 简单文件列表 |
| 4 | 执行时间 | "Crunched for 3m 5s" | 无 |
| 5 | 验证结果 | 美化格式化的 bash 输出 | 原始文本 |

## 架构设计

### 新增文件

```
src/utils/diff.ts           — 简单行级 diff 算法
src/components/DiffBlock.tsx — diff 可视化组件
src/components/TaskSummary.tsx — 结构化任务总结组件
```

### 修改文件

```
src/components/ToolCallBlock.tsx — 添加 diff 统计信息
src/screens/ReplScreen.tsx      — 集成 diff/总结/时间/思考摘要
src/queryStream.ts              — 添加 timing 到 done 事件
src/types/events.ts              — 更新事件类型定义 (如存在)
```

### 数据流

```
用户输入
  ↓
queryStream 处理
  ↓
tool_start(toolId, toolName, input)
  → ReplScreen: 为 edit/write 工具记录操作信息
  → 对 edit 工具: 从 input.old_string / input.new_string 提取 diff 原材料
  ↓
tool_end(toolId, result)
  → ReplScreen: 生成 diff hunks, 附加到 toolProgresses
  ↓
done(totalTurns, messages)
  → ReplScreen: 计算执行时间, 构建结构化总结
  → 渲染 TaskSummary 组件
```

## 组件设计

### 1. DiffBlock (`src/components/DiffBlock.tsx`)

```
┌─────────────────────────────────────────────────────────────┐
│ ⎿  Edit tank_game.py — +444/-356 lines                     │  ← 折叠态 (默认, >20行)
╞═════════════════════════════════════════════════════════════╡
│  tank_game.py                                              │  ← 展开态
├─────────────────────────────────────────────────────────────┤
│   1  """                                                    │
│   2 -坦克大战 (Tank Battle) - 经典街机游戏 改良版           │
│   2 +坦克大战 (Tank Battle) - 经典街机游戏 优化版 v3.0     │
│   3   =============================================          │
│   4  使用 Pygame 编写的经典坦克大战游戏                     │
│  ...                                                       │
└─────────────────────────────────────────────────────────────┘
```

**行为:**
- `<20 行 diff`: 自动展开
- `>=20 行 diff`: 折叠，按 'o' 展开
- 添加行绿色 (theme.diffAdded), 删除行红色 (theme.diffRemoved)
- 行号显示
- 统计信息在头部: `+N/-M lines`

### 2. ToolCallBlock 增强

当前: `● Write  (tank_game.py)`
增强: `● Write  (tank_game.py) — +120 lines`

工具完成后，在工具名行尾添加 diff 统计:
- Write: `+N lines`
- Edit: `+N/-M lines`

### 3. TaskSummary (`src/components/TaskSummary.tsx`)

任务完成时渲染:

```
🚀 任务完成 (3m 5s)

📁 文件变更
  ● tank_game.py  (Edit)   +444/-356
  ● another_file.py (Write) +50 lines

📊 总结
  - 3 files modified
  - 494 lines added, 356 lines removed
```

### 4. 思考摘要增强

在 thinking_done 事件中:
1. 从 thinking 文本提取第一句作为摘要
2. 显示在折叠块之前:

```
Thought for 29s · searched 3 patterns · read 1 file

● 看了你的坦克大战游戏代码，非常完整！我来做全面的优化...

  ∴ Thinking  29.0s · 2.4k tokens  (o to expand)
```

## 状态管理变更 (ReplScreen)

```typescript
// 新增状态
const executionStartTime = useRef(Date.now());
const diffCache = useRef<Map<string, DiffResult>>(new Map());
const thinkingSummaryRef = useRef<string>('');

// ToolProgress 扩展
interface ToolProgress {
  name: string;
  input: any;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'cancelled';
  diff?: DiffResult;  // 新增
}
```

## diff 算法设计

实现简单的 LCS (Longest Common Subsequence) 行级 diff:

1. 分割 old_string / new_string 为行数组
2. 用 LCS 算法找到相同行序列
3. 生成 hunk，每 hunk 含上下文 3 行
4. 统计 added / removed 行数

不引入外部依赖，纯 TypeScript 实现。

## 实施步骤

1. 实现 `src/utils/diff.ts` — diff 算法
2. 实现 `src/components/DiffBlock.tsx` — diff 展示组件
3. 实现 `src/components/TaskSummary.tsx` — 任务总结组件
4. 修改 `src/components/ToolCallBlock.tsx` — 添加 diff 统计
5. 修改 `src/screens/ReplScreen.tsx` — 集成所有增强
6. 修改 `src/queryStream.ts` — 添加 timing
7. 编译验证 (`npm run build`)
8. 运行测试验证输出效果

## 约束

- 仅修改展示层，不改变工具执行逻辑
- 向后兼容，不破坏现有功能
- diff 算法不引入新依赖
- 所有改动在 `src/` 源码目录，通过 `tsc` 编译到 `dist/`
