# Exa for DeepSeek Harness

为内置的 `web_search` / `web_fetch` 提供可选的 **Exa** 后端。插件默认加载，只向 `ctx.web` 注册提供方，不覆盖宿主 `web` 配置。工具参数和结果卡片仍由 `@deepseek-ai/dsh-tool-web` 提供。

## 安装与选择后端

在 Harness 的**插件 → 添加插件**中选择本目录。配置 `EXA_API_KEY` 后，打开**插件 → 官方 → 网页搜索与获取**，按需选择搜索或获取提供方并保存，两项可独立设置。

| 工具 | 菜单名称 | 配置 ID | Exa 接口 |
|---|---|---|---|
| `web_search` | Exa Search | `exa-search` | `POST https://api.exa.ai/search` |
| `web_fetch` | Exa Contents | `exa-fetch` | `POST https://api.exa.ai/contents` |

**从旧版升级**：新版不再强制使用 Exa。若之前依赖插件的默认覆盖，更新生效后请检查上述两项；要继续使用 Exa，请显式选中对应提供方。插件不会清除用户另行保存的选择。

DSH `0.3.0-rc.4` 优先使用 `web.searchProvider` / `web.fetchProvider`，未设置时读取对应的 `DSH_WEB_SEARCH_PROVIDER` / `DSH_WEB_FETCH_PROVIDER` 环境变量。若仍未指定，搜索优先使用当前模型路由对应的可用 DeepSeek 后端；没有可用的优先项时，搜索和抓取都会自动使用唯一可用的提供方（可能是 Exa），多个可用则报 `WEB_PROVIDER_AMBIGUOUS`，需手动选择。

## 密钥

默认从 `EXA_API_KEY` 解析，优先级：

1. 插件配置里的字面 `apiKey`；
2. `ctx.credentials`（Models 页面写入的 `.credentials.yaml`，其下再叠加进程环境、项目 `.env`、`~/.dsh/.env`）；
3. 启动环境快照（`launchEnvironmentOf`）。

可在启动环境或 `~/.dsh/.env` 中设置 `EXA_API_KEY`。注册时不读取密钥，只有调用 Exa 时才会解析。

## 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `apiKey` | `''` | 字面 key；优先于 `apiKeyEnv` |
| `apiKeyEnv` | `EXA_API_KEY` | 凭据引用名 |
| `baseURL` | `https://api.exa.ai` | REST 根地址 |
| `timeoutMs` | `25000` | provider 自身资源超时；工具层另有 30s/60s 预算 |
| `searchType` | `auto` | `auto` / `neural` / `keyword` / `fast` / `instant` / `deep` |
| `searchNumResults` | `8` | 每次搜索请求的结果数，服务层还会按 `searchMaxResults` 截断 |
| `searchHighlights` | `true` | 请求 Exa highlights，作为来源 snippet |
| `searchSummaries` | `false` | 请求 Exa 逐页 summary；会计费，开启后优先于 snippet 展示 |
| `searchMaxSnippetChars` | `600` | snippet 截断长度 |
| `searchIncludeDomains` / `searchExcludeDomains` | `[]` | 站点过滤；seam 不提供模型参数，只能按配置固定 |
| `fetchMaxCharacters` | `100000` | 抓取正文上限 |
| `fetchMaxAgeHours` | `0` | `0` = 实时抓取；`-1` = 只用缓存；省略语义见 Exa 文档 |
| `fetchLivecrawlTimeoutMs` | `15000` | 实时抓取超时 |

## 行为与限制

- **搜索结果**：`sources[]` 来自 Exa `results[]`；`snippet` 取 highlights（否则取正文前缀），`publishedAt` 取日历日期。`content`（模型可见的“answer”）不填，工具只列来源。
- **抓取结果**：Exa `/contents` 返回的是正文，不暴露目标页 HTTP 状态和重定向链，因此成功统一报告 `HTTP 200`，`body.kind = 'text'`（避免工具层二次做 HTML→Markdown）。
- **取消**：调用方 `AbortSignal` 与 provider 超时合并；取消映射为 `WEB_ABORTED`。
- **无密钥**：`available()` 只检查配置。若选中 Exa 但未提供密钥，调用时返回 `WEB_PROVIDER_CREDENTIAL_MISSING`。
- **禁用或卸载**：若已在设置、部署配置或环境变量中指定 Exa，请先切回其他可用后端。插件卸载只撤销注册；仍指向 Exa 的调用会报 `WEB_PROVIDER_CONFIGURED_MISSING`。

## 开发与验证

源码在 `src/index.ts`，`pnpm run build` 用 TypeScript 编译器生成不纳入 Git 的 `dist/index.js`；修改源码后必须重新构建，不要手改产物。包入口指向构建产物，加载器使用的包名与插件条目没有变化。

当前兼容与类型检查基线为 DSH `0.3.0-rc.4`（Cordis `4.2.1`、Schemastery `3.20.1`）。

通用方法见 [仓库测试指南](<../docs/testing.md>)，结果可按 [验收模板](<../docs/templates/test-report.md>) 记录。

```bash
pnpm run typecheck
pnpm run build
node --check dist/index.js
pnpm test
```

测试检查 Bundle 不覆盖宿主配置，并在隔离的 Cordis 和 `WebRuntime` 中验证注册、选择与卸载。请求参数、结果映射、错误码和取消路径使用受控的 `fetch` 响应，不发真实 Exa 请求。实际安装后，在「网页搜索与获取」中确认两个选项可见且原有显式选择未变；真实请求需另行授权。
