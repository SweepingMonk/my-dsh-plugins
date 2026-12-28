# Codebase MR review

把 `code.byted.org` 的合并请求接入 DSH 官方的「代码评审」页。它是一个 **Host-only** 的 `ForgeProvider`：不新增页面或按钮，复用官方「变更请求与工作树」套件的评审列表、详情、对话与右侧栏 diff。

## 依赖

1. DSH `0.4.0-rc.1`（`engines.dsh: ^0.4.0-rc.1`）。
2. 在「Plugins」启用官方套件 **「变更请求与工作树」**（`@deepseek-ai/dsh-experimental-forge-bundle`）。本插件注册的 provider 需要它提供的 `forge` 服务。
3. 宿主安装 `bytedcli` 并完成登录。命令参数、有实际实现支撑的 review 参数和输出契约按 `bytedcli 0.225.0` 核对。

   ```sh
   bytedcli auth login
   bytedcli codebase user get @me
   ```

本插件不读取、不保存 bytedcli 的凭据；凭据由 bytedcli 自己管理。它只注册 provider，不覆盖宿主已有的 Forge provider 或默认选择。

## 使用

- 待评审列表 (`review-requested`) 只列 open、非 Draft 的 MR；我发起的列表 (`authored`) 使用 `search mr --author @me`，保留 Draft。计数与列表都完整读取分页；游标不前进时报错。
- 点开 MR 可看概要、变更和对话。完整 patch 来自 `mr diff`，提交列表来自 `commit list --base <BaseCommitId> --target <SourceCommitId>`，任意 parent-head 比较通过只读 `ListDiffFileContents` 生成。
- `fetchBriefs` 只读取状态所需信息，不下载 reviewer 列表或行数；mergeability 读取后再次校验 MR 版本。`fetchChecks` 与轮询用的有限 `mr status` 分开，固定仓库、内部 MR ID、head，通过 `ListCheckRuns` 完整翻页并在末尾校验 head。
- 行内讨论支持回复、解决/重新打开、编辑/删除、已阅文件和 pending draft。独立 review／整组 pending review 可以评论、批准或请求修改；带新行内评论的完整 review 也受支持，安全约束见下文。
- 支持 user/bot reviewer 请求、`Re-run/Rerun/retry` 检查操作和 rebase 更新分支。Reviewer 候选以建议优先，精确 profile 用于补资料或补充候选；team 请求会被明确拒绝。
- 可读取自动合并状态；仅在宿主确认 `CurrentUser.CanUpdate` 时提供关闭操作。rebase 只在 source 落后、同仓且仓储确认可写时开放。
- 对话沿官方 Forge 的 workspace／Session 绑定机制工作；本插件不建立额外 MR 状态或后台通知。

## MR Version 的含义

沿用 GitLab 的 diff-version 语义，但字段来自 Codebase：

| Codebase 字段 | 含义与用途 |
|---|---|
| `BaseCommitId` | 此次版本记录的 merge base。作为 MR diff 和 commits 范围的起点。 |
| `TargetCommitId` | target branch 当时的 tip。用于理解目标分支状态，不等同于 Source head。 |
| `SourceCommitId` | MR head。所有 stale 校验及 review 的显式 `--commit-id` 均固定于此。 |

`DivergedCommitsCount` 表示 source 落后 target 的提交数。写入新旧行位置时使用 `BaseCommitId` 和 `SourceCommitId`，不把 target tip 当作 merge base。提交列表以 newest-first 获取，按 `CommitsCount` 获取及截取最早的提交（默认最多 250 条）并反转为 oldest-first；最后复读版本，避免混用两个 push。

## ForgeProvider 能力边界

| 能力 | 支持与理由 |
|---|---|
| `merge` | **不支持。** `MergeMergeRequest` 没有 expected-head 字段，预读后 merge 存在 TOCTOU，插件拒绝且不调用写命令。`mergeMethods` 仍忠实映射仓库与 MR 设置，不能把这理解为可直接合并。 |
| `submit-pending` | 支持。当前用户在当前 MR 的全部 drafts 是一个固定 opaque ID 的 pending review；发布指定内部 MR ID、head 和 review event。 |
| `discard-pending` | 支持逐条删除已枚举 drafts。部分删除后失败立即返回 `unknown` 并注明进度，绝不自动重试。 |
| `submitReview` 带新行内评论 | 支持但先拒绝已有 drafts。新草稿创建失败时尽力删除本次已创建项；发布结果不确定时不清除、不重试；明确拒绝后只有复读确认本次草稿全部未发布才清理。 |
| `commits` / `compare` | 支持。前者使用已验证的 MR Version 范围，后者精确校验两个 SHA 及每个文件的 `RawPatch`；缺内容或截断不会冒充空 diff。 |
| `fetchChecks` / `rerunChecks` | 完整读取 `Result.CheckRuns`，不合并 branch/MR 两组重复结果。只选择当前失败检查自身暴露的 rerun 操作；部分成功返回 `unknown`。 |
| `requestReviews` / `reviewerCandidates` | 支持 user/bot 与限定候选搜索。没有任意用户目录的通用模糊搜索；team 不是 Codebase reviewer 参数，明确拒绝。 |
| `updateBranch` | **仅支持 `rebase`**，使用 source／target branch 与 head 预检。没有等价 merge 更新命令。 |
| `setAutoMerge` | **仅支持关闭**。`AutoMerge` 开启更新没有 expected-head，不通过预读伪装原子条件。 |
| `involved` viewer | 不提供。`--attention @me` 是待处理集合，不等于 Forge 的其他参与、再排除作者/待评审。 |
| `mergeBase` | 支持。通过 `GetMergeBase` 计算任意两个 revision 的共同祖先；空结果或不可读响应明确失败，不把输入 base 或 Version 的 target tip 冒充为 merge base。 |

## 会写入 code.byted.org 的操作

上述评论、评审、已阅、reviewer、检查、rebase 和关闭自动合并的操作都是**真实写操作**，按当前 bytedcli 账号的权限生效，插件不会自动重试 mutation。

- 有 head 的操作先读当前 Version，不等则 `stale`。Review 行位置、受审 commit 及 pending draft 显式固定到该 Version。线程／评论 ID 还必须属于当前 MR 的实际 threads。
- CLI 明确拒绝通常返回 `failed`；超时、进程中断、不能确认结果，或部分操作已经成功后返回 `unknown`，请先核对 MR 再操作。`changeState` / `addComment` 没有 head 参数，按平台当前状态提交。
- `codebase api` 只用于指定只读端点，不用于规避写命令的参数与安全检查；所有 mutation 使用对应的 Codebase 子命令。

## 配置（`cordis.patch.yml` 该行的 `config`）

| 字段 | 默认值 | 说明 |
|---|---|---|
| `cliCommand` | `bytedcli` | bytedcli 可执行文件名或绝对路径 |
| `timeoutMs` | `25000` | 单个 bytedcli 调用的超时（低于 Forge 默认 30s fetch 期限） |
| `maxOutputBytes` | `16777216` | 单个输出流上限；超出返回 `too-large` |
| `maxViewerItems` | `100` | 列表一页上限（bytedcli 最大 100） |
| `viewerCacheMs` | `300000` | 当前登录名的内存缓存时长 |
| `maxFetchConcurrency` | `4` | 批量 `fetch` 的并发上限 |

所有 provider 调用都受调用方 signal 和插件生命周期 signal 约束。JSON 与 raw API 各自解释响应；raw HTTP 200 中的 `ResponseMetadata.Error` 不会被当作成功。每个输出流都有大小限制，不使用 shell 拼接命令。

## 数据与边界

- `readReview` 要求能证明 comments 的 MR 最新 Version 正处于请求的 `SourceCommitId`。Positions 的最后一条且 `Outdated=false`、`NewCommitId` 等于 head 时作为 `current`，第一条作为 `original`；无位置的 file thread 保留 `subject=file`。无法证明 head 时不会照常返回成功。
- `fetch` 并行读取 `mr get`、`mr status --all-checks`、`mr reviewer list`、`repo get`，只组合同一 head 的详情和状态。行数通过 `mr files --version` 读取并验证版本和 range，按 `(MR, base, head)` 缓存在内存；不以下载整份 patch 来凑行数。
- 完整 patch 只在变更页按需用 `mr diff` 读取。校验版本、范围、文件两端 SHA、mode 和截断；非二进制文件缺 `RawPatch` 是失败，不是空文件。
- `fileText` 解码 Codebase 的 `base64` 内容；binary、LFS pointer、过大或截断文件不会冒充可显示文本。
- `findByHead` 排除 repository 默认分支、fork 和无法确认同仓归属的结果。头部查询失败不会被吞掉并伪装为空列表。
- Reviewer、thread 和 check 数据缺失/截断会报错或明确标记，不把“未读到”当作“空集合”。没有等价 `closes_issues` 命令时，`closingIssuesTruncated=true` 表示完整列表未知；关联 work-items 不混充 closes issues。
- 状态、评审人管理和 rebase 依赖 `CurrentUser` 的相应权限；未知权限保持保守。直接发命令时，平台仍会检查权限并返回实际错误。
- `reviewEvents`、`stateChanges` 和 reviewer verdict 使用可用的宿主字段推导；本人 MR 不提供自己批准／请求修改。活动事件中的行内评论计数为 0，因为 CLI 的活动记录没有这个字段。
- 需要 checkout 时由官方「对话」的 workspace 选择器决定；工作区不是该仓库的检出时官方会提示 agent 读不到源码，右侧 diff 仍可看。

## 开发

在 `dsh-forge-codebase/` 下：

```sh
pnpm run typecheck
pnpm run build          # tsc -> dist/
node --check dist/index.js
pnpm test               # node --test test/*.test.ts
```

`dist/` 是不纳入 Git 的构建产物；本地安装前以及修改 `src/` 后都要执行 `pnpm run build`。版本与真实写入验收需要分别证明：类型/单元测试不等价于 real Codebase mutation 或宿主 UI 已生效。
