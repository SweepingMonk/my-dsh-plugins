# 仓库工作约定

本仓库维护独立的 DSH（DeepSeek Harness）插件，各插件目录自行声明依赖、构建与测试命令。本文件规定插件改动的开发流程，并给出环境事实、命令与已知陷阱；测试方法论见 [测试指南](<docs/testing.md>)，交付结论用 [验收模板](<docs/templates/test-report.md>)。按任务风险采用适当深度，不为小改动引入测试框架。

## 开发流程

插件改动按三个阶段推进，上一阶段的产出是下一阶段的输入。涉及插件行为、对外接口、兼容性或不可逆操作的改动，阶段 2 的方案须先交用户确认，未确认不动代码；其余改动可直接推进，但仍按此顺序组织。

### 阶段 1 · 明确需求与不确定点

- 先读目标实现、已有测试、manifest 与工作区差异；保留与当前任务无关的改动。
- 涉及 Client 界面时先读 [插件 UI 规范](<docs/ui-guidelines.md>)。以目标版本 DSH 的同类原生界面为设计基准，不以仓库已有插件为样板；方案中注明官方参照、差异原因和适用的 UI 验收项。
- 复述要解决的问题，列出不确定点：与描述冲突之处、存在多种合理行为的地方、涉及接口、兼容、数据或权限的部分。
- 会改变外部行为或实现路径的不确定点必须先问，不能假设后直接实现；细小的、可回退的选择可先声明假设继续，但须写进方案。
- 明确本次不做什么，不顺手扩大范围。

### 阶段 2 · 设计方案与验收标准

- 方案写清：改哪些文件、interface 与 seam 在哪、数据与资源流、失败/取消/卸载路径、与宿主版本基线的兼容。
- 验收标准写成可观察断言（成功、合理失败、边界、取消、过期结果、替换与卸载），并标明由哪一层证据证明：行为测试、构建/语法检查、真实依赖或宿主 UI。
- 确认可用测试命令与工作目录，列出未验证范围；方案确认后再实现。

### 阶段 3 · 实现与验证

- 按方案实现，不夹带无关改动；偏离方案时先说明原因。
- 逐条对照验收标准取证，证据不足就降低结论，不把未运行写成通过。
- 交付时给出实际命令、工作目录、退出结果、覆盖范围与剩余风险。

纯文档或单行修复可压缩阶段 2，但仍要先澄清不确定点。

## 环境事实

- 根目录没有 `package.json`、统一 test/CI 或工作区配置；不要在根目录跑 `npm test`，命令都在各插件目录内。
- 各插件互相独立：`markdown-mermaid` 和 `markdown-svg` 是 Client 插件，源码在各自的 `src/`；`web-search-exa` 是 Node 插件，`index.js` 即源码；`opencode-console-reasoning` 是 Host 插件，`index.js` 与 `src/` 即源码。
- 依赖默认已就绪，不自行触发安装；`docs/` 只放开发规范、方法论与报告模板，不存放代码。

## 工作目录与命令

先读目标插件 manifest 确认命令，再进入对应目录执行。命令的适用条件与限制见 [测试指南](<docs/testing.md>)。

| 插件 | 工作目录 | 构建 | 测试 |
| --- | --- | --- | --- |
| Chat Mermaid | `markdown-mermaid/` | `node build.mjs` 生成 `client.js` | `node --check client.js`；`node --test --test-timeout=5000 test/*.test.mjs` |
| Chat SVG | `markdown-svg/` | `node build.mjs` 生成 `client.js` | `node --check client.js`；`node --test --test-timeout=5000 test/*.test.mjs` |
| Exa web search | `web-search-exa/` | 无构建步骤 | `node --check index.js`，仅语法检查，尚无行为测试 |
| OpenCode console reasoning | `opencode-console-reasoning/` | 无构建步骤 | `node --check index.js`；`node --test --test-timeout=5000 test/*.test.mjs` |

markdown-mermaid 另有 `npm run test:coverage`，参数见其 manifest；覆盖率只覆盖 `src/` 的核心模块。

## 易踩的坑

- `markdown-mermaid/client.js` 和 `markdown-svg/client.js` 是 esbuild 产物且已入库：改 `src/` 后必须重新构建，不要手改产物。产物 smoke test 读的是已生成的 `client.js`，源码变化时先构建再测试。
- `web-search-exa` 的 patch 覆盖宿主 `web` 行固定 provider：只禁用或卸载插件会把该行留在 `exa-search` / `exa-fetch` 上并报 `WEB_PROVIDER_CONFIGURED_MISSING`，回滚须连同该行一起还原。
- 测试只覆盖插件自身逻辑。宿主传参、生命周期与接入仍需单独验证；Chat Mermaid 和 Chat SVG 仅作用于 Chat 流，不涉及右侧文档预览。
- `opencode-console-reasoning` 是唯一会写 `$DSH_HOME/cordis.patch.yml` 的插件：它只改 console 标记块内的 `llm-pi-ai` 行，而 `opencode-console` 每次 `setup`/`sync` 都重写该块，所以卸载插件不会撤销已写入的 `reasoningEfforts`，要让 console 原文回来须重跑一次 `sync`。改动它的代码后需重启 DSH 才会加载新模块（已安装 bundle 继续运行上一代模块），只有行配置与 patch 内容能热生效。
- 语法检查通过不等于功能正确，安装成功也不等于 UI 生效。接口基线以各插件 README 记录的 DSH 版本为准，升级后重新核对。

## 实现与测试

- 测试直接调用生产模块的 interface；只在真实外部依赖的 seam 注入 adapter，不复制待测算法，不为测试构造另一套实现。
- 优先验证可观察行为：成功、合理失败、真实边界、取消、过期结果、替换与卸载。资源应有明确所有权，清理须可重复且不重复释放。
- 用受控 Promise、明确开始/完成信号或适当的虚拟时钟推进异步；不用 sleep 猜测顺序。测试超时只是防挂起护栏。
- 保留关键竞态与历史缺陷测试；删减重复用例和脆弱的源码/CSS 形状断言时，说明原断言保障转移到哪里，或明确不再覆盖。安全策略不可只为减量而失去必要验证。
- 覆盖率用于定位遗漏，不设盲目的 100% 目标；审查“删除关键判断、颠倒顺序、漏掉释放后测试是否会失败”。

## 交付前

- 运行变更相关的行为测试；运行适用的构建/语法检查。产物 smoke test 依赖当前源码时，先构建再测试。
- 审查最终差异；记录实际命令、工作目录、退出结果、覆盖范围与未验证项，不把未运行写成通过。
- 真实第三方引擎、宿主集成及 UI 验收与核心测试分开报告；模拟环境不是实际视觉/交互证据。
- 遵守用户允许的验证工具、环境和权限；工具不可用时降低结论，不擅自连接个人浏览器、改 profile、启用组件或切换会话模式。
- 安装/启用/升级插件、真实外部请求等操作可能改变共享状态、产生费用或涉及凭据；仅在当前请求授权范围内执行。不要把本次会话的特定限制推广为所有任务的永久禁令。

## 参考

- [仓库说明](<README.md>)：插件列表与入口。
- [测试指南](<docs/testing.md>)：验证层次、异步测试、资源所有权与用例取舍。
- [验收模板](<docs/templates/test-report.md>)：交付结论的记录格式。
