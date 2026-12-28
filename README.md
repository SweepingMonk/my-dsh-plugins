# My DSH plugins

本仓库维护独立的 DSH 插件，各目录自行声明依赖、构建与测试命令；目前没有仓库级统一测试脚本。

## 插件

- [Chat Mermaid](<markdown-mermaid/README.md>)：通过聊天 Markdown fence 扩展点显示 Mermaid 图表。
- [Chat SVG](<markdown-svg/README.md>)：在聊天中以浏览器图片模式预览 SVG，支持源码切换和放大查看。
- [Exa](<web-search-exa/README.md>)：提供网页搜索与正文提取后端。
- [AnySearch web search](<web-search-anysearch/README.md>)：注册可独立选择的搜索与正文提取后端，不覆盖宿主默认配置。
- [OpenCode console reasoning](<opencode-console-reasoning/README.md>)：为 opencode-console 写入 home patch 的模型路由补回推理深度档位。
- [Codebase MR review](<dsh-forge-codebase/README.md>)：把 code.byted.org 的合并请求接入官方「代码评审」页的 Host-only ForgeProvider。

## 开发与验证

在根目录执行以下命令，可以依次构建所有插件：

```sh
node build.mjs
```

脚本不自动安装依赖。构建前会检查声明了 `dependencies` 或 `devDependencies` 的构建目标是否有本地 `node_modules` 目录；如果缺失，会一次列出所有受影响的插件并退出，不启动任何构建。请在提示的插件目录按锁文件安装依赖，再重跑全量构建。

预检不验证已安装依赖的完整性。通过预检后仍按顺序构建，任一插件构建失败时立即停止并返回非零退出码。只想构建单个插件时，进入对应目录运行 `pnpm run build`。

插件手写源码位于 `src/`，Node 测试位于 `test/*.test.ts`，真实浏览器测试使用 `test/*.browser.ts`。DSH 运行时读取构建生成的 JavaScript，所有插件的产物统一写入不纳入 Git 的 `dist/`；Client 产物使用 `dist/client.js`，Host 入口使用 `dist/index.js`。不要手改产物，添加本地插件前先构建。

- [插件 UI 规范](<docs/ui-guidelines.md>)：以 DSH 原生界面为基准，按场景选用控件、布局与交互，附 Chat 图形预览设计和验收清单。
- [通用测试指南](<docs/testing.md>)：如何选择验证层次、设计可控异步测试、管理资源所有权及精简用例。
- [Agent 工作清单](<AGENTS.md>)：三阶段开发流程（澄清不确定点 → 设计与验收标准 → 实现与验证）、环境事实、命令速查、易踩的坑与交付要求。
- [验收报告模板](<docs/templates/test-report.md>)：记录假设、命令、证据、未覆盖部分和结论。

先阅读目标插件的说明和 manifest，再选择相关命令。不要把构建成功、核心测试通过或插件已安装等同于真实功能验收。
