# My DSH plugins

本仓库维护独立的 DSH 插件，各目录自行声明依赖、构建与测试命令；目前没有仓库级统一测试脚本。

## 插件

- [Chat Mermaid](<markdown-mermaid/README.md>)：通过聊天 Markdown fence 扩展点显示 Mermaid 图表。
- [Exa web search](<web-search-exa/README.md>)：提供搜索与抓取后端。

## 开发与验证

- [通用测试指南](<docs/testing.md>)：如何选择验证层次、设计可控异步测试、管理资源所有权及精简用例。
- [Agent 工作检查清单](<AGENTS.md>)：修改前、修改中和交付前的最低要求。
- [验收报告模板](<docs/templates/test-report.md>)：记录假设、命令、证据、未覆盖部分和结论。

先阅读目标插件的说明和 manifest，再选择相关命令。不要把构建成功、核心测试通过或插件已安装等同于真实功能验收。
