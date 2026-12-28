# AnySearch for DeepSeek Harness

独立 Host 插件，直接调用 [Search](https://www.anysearch.com/docs/api-endpoints/v1-search) 和 [Extract](https://www.anysearch.com/docs/api-endpoints/v1-extract) REST 接口。参考 [AnySearch 官方插件 0.2.0](https://github.com/anysearch-team/anysearch-dsh/tree/feaf2e003bacd06d00e80421ae13bcc2decc3618) 的 Provider 和 Client 职责划分，不依赖该包，不增设工具、提示词或页面。

## 选择后端

在 DSH 插件管理中添加本目录。Bundle 只插入 `web-provider-anysearch`，不会写入或修复 `web` 行。加载时不读密钥、不发起探测。按需要在宿主中选择：

| 原生工具 | 宿主字段 | 本插件的值 |
| --- | --- | --- |
| `web_search` | `searchProvider` | `anysearch-search` |
| `web_fetch` | `fetchProvider` | `anysearch-fetch` |

例如可以只选 `anysearch-search`，抓取继续使用 `http`。如果用宿主 patch 手动配置，注意整块 `config` 会被替换，保留另一项原有选择。未指定时由 DSH 决定：搜索优先匹配模型路由，其他情况下唯一可用项可被自动选中，多项可能报 `WEB_PROVIDER_AMBIGUOUS`。如不希望走 AnySearch，请明确选定其他后端。

禁用或卸载前，先将选中本插件的字段切回其他可用后端。DSH 不会自动绕过失效的固定选择（`WEB_PROVIDER_CONFIGURED_MISSING`）。插件卸载会注销两项，并取消在途请求。

## 凭据与请求

按调用从 `ctx.credentials` 读取 `ANYSEARCH_API_KEY`。未配置时不发 Authorization，使用[匿名额度](https://www.anysearch.com/docs/usage-and-rate-limits)；凭据读取失败或密钥被拒绝时不会匿名重试。带密钥的 401/403 使同一实例的两项能力一起冷却，默认 30 秒，支持数字型 Retry-After（上限 300 秒）；更新对应托管凭据会解除冷却。没有自动重试或跨引擎回退。

选用搜索时查询词会发送至 AnySearch；选用提取时完整 URL 会发送至 AnySearch，只提交公开网址，勿提交带令牌的链接或内部地址。自定义 HTTPS 端点也会收到凭据，只能使用可信服务。

| 插件字段 | 默认值 | 含义 |
| --- | --- | --- |
| `apiKeyEnv` | `ANYSEARCH_API_KEY` | 凭据引用名，不是密钥本身 |
| `baseURL` | `https://api.anysearch.com` | 不含 `/v1`，不跟随重定向 |
| `searchNumResults` | `8` | 1–10，与宿主单次上限取小值 |
| `searchMaxSnippetChars` | `600` | 摘要长度；缺失时取正文前缀 |
| `fetchMaxCharacters` | `50000` | 返回正文的字符上限 |
| `searchTimeoutMs` / `fetchTimeoutMs` | `25000` / `35000` | 包含凭据解析和响应读取；宿主可提前取消 |

搜索仅返回可引用的 HTTP(S) 来源，忽略相对发布时间。提取成功的 `200` 表示 API 成功，不是源站状态；返回原始网址和纯文本，不能还原最终重定向地址。`truncated` 只标记本地截断或上游明确的截断标记，不能识别上游静默截断的 JSON/Markdown。响应体限制 4 MiB。

## 离线验证

基线 DSH 0.3.0-rc.4，Cordis 4.2.1。开发依赖就绪后在此目录运行：

```sh
pnpm run typecheck
pnpm run build
node --check dist/index.js && node --check dist/client.js
pnpm test
```

`dist/` 由 TypeScript 生成，不纳入 Git。测试在独立 Cordis Context 中使用真实 WebRuntime、替身凭据和模拟 HTTP，不访问真实账户或当前 profile。
