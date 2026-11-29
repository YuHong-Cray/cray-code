# 🦀 Cray Code

> **一个独立开发、可持续维护的终端 AI 编程 Agent。**
> 支持 MCP、Skills、Sub-agent 与多模型接入，可完全跑在本地或任意 OpenAI 兼容端点。

[![npm version](https://img.shields.io/npm/v/cray-code?color=cb3837)](https://www.npmjs.com/package/cray-code)
[![npm downloads](https://img.shields.io/npm/dm/cray-code)](https://www.npmjs.com/package/cray-code)
[![license](https://img.shields.io/npm/l/cray-code?color=blue)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org)

![demo](docs/demo.gif)

---

## 为什么会有这个项目

Claude Code 用起来很好，但它是闭源的。我想搞清楚一件事：

**一个能改代码的 Agent，底层到底是怎么工作的？** 工具调用怎么调度、上下文怎么裁剪、
子 Agent 怎么隔离、MCP 协议怎么接进来？

所以从 2026 年 5 月开始，我利用业余时间自己写了一个。目前已经迭代 **40 个版本**，
在 npm 上持续发布，代码全部开源。

它不是一个玩具 demo。它是**能真正拿来干活**的终端 Agent。

---

## 30 秒上手

```bash
npm install -g cray-code

cray --setup        # 首次配置：选模型、填 API Key
cray                # 开始交互
cray "review 这个项目"   # 直接带任务启动
```

不需要 Docker、不需要注册账号、不需要联网验证。**填个 API Key 就能跑。**

---

## 它能做什么

| 能力 | 说明 |
|---|---|
| **🔌 MCP 协议** | 完整支持 stdio / SSE / WebSocket 三种传输，可接入任意 MCP Server |
| **📜 Skills 系统** | 用 Markdown 定义技能，支持工具限制与模型覆盖，`/skill` 调用 |
| **👾 Sub-Agent 编排** | 派生受限权限的子 Agent，结构化返回结果，避免无限递归 |
| **🧠 多模型接入** | Anthropic / OpenAI / DeepSeek / Ollama / OpenRouter / 任意 OpenAI 兼容端点 |
| **🔧 统一工具层** | 文件读写、Shell、MCP、Skill、Agent 全部走同一套 `ToolDef` 接口 |
| **💾 会话持久化** | 会话保存、断点续跑、上下文自动压缩 |
| **🔐 四级权限** | `default` / `acceptEdits` / `bypass` / `plan`，工具级精细控制 |
| **⚡ 流式输出** | 实时显示思考过程与工具调用，Async generator 事件循环 |

---

## 服务器测试技能包

如果你做服务器测试，可以配合安装
[cray-server-test-skills](https://github.com/YuHong-Cray/cray-server-test-skills)：

```bash
git clone https://github.com/YuHong-Cray/cray-server-test-skills.git
mkdir -p ~/.cray/skills && cp -r cray-server-test-skills/*/ ~/.cray/skills/
```

提供 Redfish 巡检、BMC SEL 分析、fio 存储基线、dmesg 硬件排查、兼容性矩阵五个技能。

---
## 和 Claude Code 有什么区别

**如果你只是想要一个开箱即用的产品，Claude Code 更好用，这个我承认。**

Cray Code 面向的是另外几类人：

- **想研究 Agent 内部机制的人** —— 代码全开源，从工具调度到上下文管理都能读
- **需要用私有模型或本地模型的人** —— 不绑定任何一家厂商，Ollama 本地跑也行
- **想定制自己工作流的人** —— Skills 和 Plugin 是公开的扩展点，不用改源码
- **在国内、对数据出境敏感的人** —— 可完全离线部署，不依赖任何云服务

---

## 技术架构

```
┌─────────────────────────────────────────────────────┐
│                   CrayCode 主控                       │
│              （EventEmitter 编排层）                   │
├─────────────────────────────────────────────────────┤
│         │                │                │          │
│    ┌────▼────┐     ┌─────▼─────┐    ┌────▼────┐     │
│    │ 工具池   │     │  Agent 循环 │    │ Skills  │     │
│    └────┬────┘     └─────┬─────┘    └────┬────┘     │
│         │                │                │          │
│    ┌────▼────────────────▼────────────────▼────┐     │
│    │            Provider 层（多模型适配）        │     │
│    │  Anthropic │ OpenAI │ DeepSeek │ Ollama   │     │
│    └────────────────────┬────────────────────┘     │
│                         │                           │
│    ┌──────┐      ┌──────▼─────┐     ┌──────────┐   │
│    │ MCP  │      │  Plugin    │     │ React/Ink│   │
│    │Server│      │  Registry  │     │    TUI   │   │
│    └──────┘      └────────────┘     └──────────┘   │
└─────────────────────────────────────────────────────┘
```

**核心设计**：所有能力（文件、Shell、MCP、Skill、Sub-agent）都实现同一个 `ToolDef<Input, Output>` 接口。
模型不需要知道工具在底层是什么，只需要知道它接受什么、返回什么。这让新增能力几乎没有成本。

---

## 常用命令

```bash
cray                          # 交互模式
cray "帮我写个单元测试"          # 带任务启动
cray --dir ./my-project       # 指定工作目录
cray -p plan                  # 只给方案，不动文件
cray --resume <sessionId>     # 恢复上次会话
cray --list-sessions          # 列出所有会话
```

交互模式里用 `/` 命令：`/help` `/model` `/config` `/sessions` `/clear` `/exit`

---

## 作为库使用

```typescript
import CrayCode from 'cray-code'

const cray = new CrayCode({
  cwd: process.cwd(),
  provider: 'deepseek',
  model: 'deepseek-chat',
  apiKey: process.env.DEEPSEEK_API_KEY,
  permissionMode: 'default',
})

await cray.initialize()
const result = await cray.processMessage('Review this code')
console.log(result.finalResponse)
await cray.shutdown()
```

---

## 项目状态

- **版本**：npm 上持续发布，当前 v1.3.9
- **维护**：单人独立开发，从 2026 年 5 月至今
- **问题反馈**：欢迎提 Issue，我会看

如果你觉得这个项目对你理解 AI Agent 有帮助，**给个 Star 就是最好的支持**。

---

## License

[MIT](LICENSE)
