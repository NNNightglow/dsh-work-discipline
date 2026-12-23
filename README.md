# dsh-work-discipline（工作纪律）

把四条工作承诺做成 DeepSeek Harness（DSH）**宿主侧运行时约束**，而不是靠模型自觉。

[![npm](https://img.shields.io/npm/v/dsh-work-discipline)](https://www.npmjs.com/package/dsh-work-discipline)

## 安装

要求：DSH ≥ 0.3.0-rc.4、Node ≥ 20。

从 npm 安装（推荐）：

```bash
npx @deepseek-ai/dsh plugin --profile desktop add dsh-work-discipline
```

安装后**重启 DeepSeek Harness**（或让插件管理器热加载）生效。把 `--profile desktop` 换成你的实际 profile 名。

卸载：

```bash
npx @deepseek-ai/dsh plugin --profile desktop remove dsh-work-discipline
```

## 从 GitHub 仓库直接安装

也可以直接从源码仓库或某个提交安装（可复现）：

```bash
npx @deepseek-ai/dsh plugin --profile desktop add github:NNNightglow/dsh-work-discipline
```

```bash
npx @deepseek-ai/dsh plugin --profile desktop add github:NNNightglow/dsh-work-discipline#<commit-sha>
```

插件主页：<https://www.npmjs.com/package/dsh-work-discipline>

## 它做什么

| 承诺 | 实现方式 | 是否硬约束 |
| --- | --- | --- |
| 动手前先列 1–3 条可证伪假设，并按证据成本排序；先写验收标准 | 注入系统提示 `work-discipline:protocol` 段落 | 提示层（软约束） |
| 每约 10 次工具调用或 5 分钟必须有一次面向用户的同步 | `ctx.tools.guard()` 同步校验：超过阈值即拒绝下一次工具调用，并返回 `CHECKPOINT REQUIRED` 原因；模型一旦产出带可见 `text` 块的 assistant 消息，计数清零、继续放行 | **硬约束**（实测拦截） |
| 25 分钟还没缩小到根因就停下来问方向 | 从任务第一次工具调用开始计时，到 `rootCauseStopMinutes` 后进入 `HARD STOP`，此后该任务工具调用一律被拒，直到用户发来新消息 | **硬约束** |
| 根因确认后停止扩读，先修再按验收标准验证 | 注入系统提示 | 提示层（软约束） |

补充说明：

- 计数从插件加载后该会话的第一次工具调用开始；用户发新消息（`user/message` 且 `source.kind === 'user'`）会开启新的任务窗口并重置计数和硬停。
- 同步（checkpoint）只是任务进行中的进度汇报：写完带可见文本的消息后**继续任务**；真正结束任务的是 25 分钟根因硬停或用户发来新消息。
- 子代理 / 旁路对话（`header.origin !== undefined` 或 `delegationDepth > 0`）不受约束，只有面向用户的顶层会话生效。
- 可选的每任务工具调用总预算 `toolBudget`（默认 `0` = 关闭）。开启后达到总数也会被拦截。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖 `include:work-discipline` 的 `config`（或安装后修改 `dsh-work-discipline/cordis.patch.yml` 再重新启用）：

```yaml
- id: work-discipline
  config:
    enabled: true
    checkpointEveryCalls: 10   # 多少次工具调用无同步后拦截
    checkpointEveryMinutes: 5  # 多少分钟无同步后拦截
    rootCauseStopMinutes: 25   # 根因停线（分钟）
    toolBudget: 0              # 每任务工具调用总预算，0 = 不启用
```

## 它是怎么实现的

- `index.js` — Cordis 插件入口。`inject = ['tools', 'systemPrompt']`；在 `ctx.effect` 内注册：
  - `ctx.tools.guard()`：同步、单调、在工具执行前求值；超阈值即返回拒绝原因，模型会收到 `Error: CHECKPOINT REQUIRED ...`。
  - `ctx.systemPrompt.section()`：注入四条承诺文本；停用时自动下发"协议不再适用"的注销通知。
  - `agent/created|disposed` 与 `session/event`：按会话维护计数、最近一次"可见文本"时间、任务起点与硬停状态。
- `logic.mjs` — 纯函数逻辑（状态、可见文本判定、拦截原因），零 Host 依赖，可单测。
- 判定"可见同步"只认 assistant 消息里的 `text` 块；`reasoning` 块与工具调用不算同步。

## 开发

```bash
node test.mjs        # 或 npm test
```

测试覆盖：调用阈值、时间阈值、reasoning 不算同步、可见文本后放行、25 分钟硬停、新用户消息重置、可选总预算。

## 已验证

- 实际 DSH 会话中热加载后，第 10 次工具调用被宿主拒绝，返回 `CHECKPOINT REQUIRED: 10 tool calls since your last progress message (limit 10)...`；随后输出可见进展文本，下一次工具调用被放行。
- 系统提示段落在启用时出现、禁用时收到注销通知、重新启用后再次出现。
- `plugin_manager` 返回 `application: applied`，`include:work-discipline` 状态 `active`。

## 已知限制

- 只约束面向用户的顶层会话；子代理不约束。
- 提示层两条（假设与验收标准、根因确认即停读）依赖模型遵守，不是强制拦截。
- 25 分钟硬停后该任务不能再调用工具，需要用户发新消息才能继续；这是"停下来问方向"的直接体现。
- 状态保存在插件进程内存中，DSH 重启后重新计时。
- 仅支持 DSH Host 侧；不提供浏览器 UI。

## License

MIT
