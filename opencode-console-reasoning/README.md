# OpenCode console reasoning

为 `opencode-console` 写入 DSH home patch 的模型恢复**推理深度选择器**。

## 问题

`npx @opencode/console setup deepseek-harness` 会在 `$DSH_HOME/cordis.patch.yml` 里维护一个带标记的配置块，为 `llm-pi-ai` 声明 `opencode` / `opencode-go` 两个路由。它的模型条目只写 `id`/`name`/`contextWindow`/`maxTokens`/`input`，于是两条通往同一结果的路径同时失效：

1. 条目没有 `reasoningEfforts`，`@deepseek-ai/dsh-llm-pi-ai` 无从得知该模型可选哪些 thinking 等级；
2. `opencode-go` 的模型 id 是 `opencode-go/glm-5.3`，而 DSH 内置 pi-ai 目录里同一个模型叫 `glm-5.3`，`resolveRouteModels` 按 id 精确匹配目录条目，匹配不到就无法继承 `reasoning` / `thinkingLevelMap` / `compat`。带前缀的 id 是 console 网关在线上要求的模型名，**不能改**。

结果：适配器把模型当作非推理模型，`model.reasoning` 为假，不产出 `reasoning` 信息，模型选择器里就没有推理深度。

DSH 的 Models 设置页也救不了：它的保存写到 profile patch，而 home patch 是更靠后的层，`configEditor` 会以 `overridden by a home patch` 拒绝。**home patch 里那个块是唯一能长期生效的位置**，而 console 每次 `setup`/`sync`/自更新都会重写它。

## 行为

插件以轮询方式（默认 2s）检查 home patch：

- 只在 `# opencode-console:start` 与 `# opencode-console:end` 之间、且只对 `id: llm-pi-ai` 那一行做修改，块外的内容逐字节保留；
- 以**当前运行的 DSH 安装里**的 pi-ai 目录为准（`app.asar` 内 `dsh/node_modules/@earendil-works/pi-ai/dist/providers/data/<provider>.json`），把 `reasoning` + `thinkingLevelMap` 翻译成 `reasoningEfforts`：目录说支持的等级才写，目录说 `false` 的模型保持原样；
- 目录里没有的模型使用回退阶梯 `off/low/medium/high`（可关闭）；
- 目录把 `compat.forceAdaptiveThinking` 标为真的模型同时补上该开关，否则 pi-ai 会退回预算式 thinking，等级只影响 token 预算；
- 内容未变化时不写文件；写入是原子的（临时文件 + rename），因此 DSH 的 home patch 热加载（HMR）能立即重新解析路由，无需重启；
- console 再次覆盖该块后，下一轮轮询会重新补齐。

## 配置

加载器行配置（可选，均可省略）：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `patchPath` | `$DSH_HOME/cordis.patch.yml` | 要修的文件，绝对路径 |
| `intervalMs` | `2000` | 轮询间隔，最小 250 |
| `mode` | `fill` | `fill` 只补缺失的 `reasoningEfforts`；`refresh` 每次按目录重算 |
| `fallbackEfforts` | `{off, low, medium, high}` | 目录未收录模型的阶梯；`false` 表示不写 |
| `thinkingBudgets` | 未设置 | 写入路由级 `thinkingBudgets`，给预算式 thinking 的模型真实分档 |
| `asarPath` | 自动探测 | 显式指定 `app.asar`，用于非标准安装位置 |
| `dryRun` | `false` | 只记录将要做的修改，不写文件 |

## 已知限制

- **只影响 console 块**：手写在别处的 `llm-pi-ai` 配置不会被修改。
- **回退阶梯是假设**：目录未收录的模型是否接受 `low`/`medium`/`high` 无法从本机得知；若某个模型因此报错，把 `fallbackEfforts` 设为 `false`，或把 `mode` 设为 `fill` 并手工删掉该模型的 `reasoningEfforts`。
- **目录未收录的模型可能能力落后**：等 DSH 升级带上新目录后，用 `mode: refresh` 重跑即可对齐。
- **轮询而非事件**：文件变化最迟在一个间隔后被处理；`intervalMs` 调大会延后 console 同步后的自愈。

## 验证

`dist/` 是 tsc 构建产物，不纳入 Git；修改 `src/` 后须先重新构建，再安装或验收插件。包入口为 `dist/index.js`。

在本目录执行以下命令（仅在获准且缺依赖时运行安装命令）：

```bash
cd opencode-console-reasoning
pnpm install --frozen-lockfile --ignore-scripts
pnpm run typecheck
pnpm run build
pnpm test
node --check dist/index.js
node --input-type=module -e "const m = await import('@local/opencode-console-reasoning'); if (m.name !== 'opencode-console-reasoning' || typeof m.apply !== 'function' || JSON.stringify(m.inject) !== '[\"profileContext\"]') throw new Error('invalid Host exports')"
```

单元测试覆盖目录数据解析、等级翻译、块解析与改写、幂等、块外内容保留、无块/无行/无 providers 的静默路径，以及 asar 读取（含非归档文件与截断文件）。真实 UI 效果（模型选择器出现深度档位）需在安装后于 GUI 中确认。

## 回滚

移除本 bundle 不会撤销已写入的字段：`reasoningEfforts` 是合法配置，保留它没有副作用。若要让 console 的原始内容回来，重跑一次 `npx @opencode/console sync` 即可覆盖该块。
