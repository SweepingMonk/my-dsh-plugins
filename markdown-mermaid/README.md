# Chat Mermaid

本地 DSH 插件，通过 `conversation.chat.markdown.fence` 的 `mermaid` layer 渲染聊天图表。仅作用于 Chat 流中的带语言围栏（包括使用该出口的展开推理内容）；不注册、替换或增强右侧文档预览。

## 行为

- 仅识别明确标记为 `mermaid` 的围栏；`text` 等其他语言保持原状。
- 历史图先保留原生代码块，进入可视区域或附近才排队，轮到它执行时才调用引擎；尚未激活时不显示加载提示。若图形就绪时焦点在历史源码控件上，保留源码，可用“返回预览”查看图形。
- 排队优先级为流式及收尾任务 → 当前可见历史图 → 附近预加载图；同级保持提交顺序。快速滚动时调整排队优先级，移出预加载范围的等待任务取消，重新靠近时再提交。已开始的渲染不因滚动中断，已显示的图不会因滚出视口而销毁。
- 连续渲染之间通过 `scheduler.yield()` 或定时任务让出主线程。卸载后不缓存图形，不写入 Session 或磁盘；重新挂载的图按当前界面环境按需渲染。
- 空白内容显示原生代码块。流式生成时，首个非空版本立即尝试渲染，连续追加时每个围栏按 300ms 节流，只保留最新待处理版本。无需等到围栏闭合；这个间隔限制提交频率，不用于猜测结束，也不保证出图延迟。
- 首次成功前保留原生源码。追加期间可先看到未完成的图；暂时的语法错误不提示，保留最近成功的预览，新图解码后再替换。查看源码和放大预览不会因正常追加而自动退出。替换源码、清空、超限或切换主题时不保留旧图。
- 消息结束时复用与最终源码匹配的成功结果或在途任务，否则跳过节流立即提交最终版本。最终渲染失败才显示错误与完整源码。
- 加载、失败或超过 50,000 字符时保留原生代码块；有引擎错误信息时可展开“错误详情”。成功后显示图形，右上角的“查看源码”原位切换到宿主代码块，保留宿主复制、换行等操作。点击“返回预览”复用当前渲染结果，不再同时展开图形和源码。
- SVG 以 Blob URL 的静态 `<img>` 展示。Mermaid 使用 `securityLevel: 'strict'`、50,000 字符及 500 条边上限（`maxTextSize` / `maxEdges`）。Mermaid 13 默认只绘制 SVG 文本标签；插件不注册 HTML 标签、图标等可选插件，也不启用点击回调。
- 点击图形或右上角的“放大预览”进入看图浮层，默认适应窗口。底部的 − / ＋ 调整缩放，点击比例可选择“适应窗口”或“原始大小”。滚动平移，Ctrl/⌘ + 滚轮缩放。Esc 先收起打开的比例选项，再按一次退出；右上角关闭键或点击遮罩也可退出，关闭后焦点回到触发控件。
- 原生模态 dialog 保留在插件组件树内，不向 body 添加 portal；沿用 Desktop 顶部安全间距和拖拽排除。
- 图表统一使用宿主正文字体，并随亮暗模式切换暖白 / 深蓝灰画布、低饱和分类色和状态色。覆盖 Mermaid 13 的 24 个内置检测器 ID，包括流程图（`flowchart-v2`、`flowchart-elk`）、时序图、类图、状态图、ER 图、甘特图、饼图、旅程图、象限图、Git 图、需求图、C4、思维导图、时间线、Sankey、XY、块图、数据包、看板、雷达、架构、矩形树图和引擎信息。v13 新增但未纳入统一主题的类型（如用例图、Venn、ZenUML）或未识别类型使用 Mermaid 自带的亮/暗默认主题，不读取宿主颜色。
- 节点、主要轮廓、分组和普通连接线默认 2px；网格、坐标轴、刻度等辅助线保留 1px。这些由 `themeVariables` 的 `strokeWidth`、`clusterStrokeWidth`、`relationStrokeWidth` 等 token 设置；v13 仍以固定默认值绘制的少量主线（时序消息线和箭头、状态起始点、需求与 C4 连线、旅程线、时间线节点线、思维导图连线、看板节点、雷达图例）在 SVG 后处理中设为 2px。流程图普通箭头为开放式，矩形节点和分组恢复 8px 圆角、点线沿用 5-5 虚线；其他图的继承三角、组合菱形、时序同步 / 异步等语义箭头保持原形。不改 Mermaid 的节点排布、方向和连线路径；流程图沿用既有的 20px 画布内边距。无需额外指令。`classDef`、`style`、`linkStyle` 等显式样式仍优先。
- 相关设置变化后，流式图重新提交，历史图按视口重新激活。Mermaid 串行运行，过期排队任务跳过，旧结果不会覆盖新图，替换/卸载回收 Blob URL。

## 渲染生命周期

- 每张图的 `DiagramSession` 仅依赖 `renderer`。它按 `code`、`streaming`、`environmentKey` 判断输入是否连续，负责节流、任务取消和已交付产物的替换与释放，不读取 DOM 或解析产物内容。
- `diagram-theme.ts` 按 Mermaid 类型选择渲染配置和统一 token。Mermaid 13 移除了 `themeCSS`，所有颜色与形状 token 都经 `themeVariables` 注入，SVG 输出引用 `--mermaid-*` CSS 变量；时序、旅程、甘特、xyChart、radar、treemap、packet、C4 等图使用 v13 的扁平化专属变量名。Mermaid 13 的 Sankey 仍使用固定 Tableau 配色，后处理仅替换这些已知默认色，不影响用户自定义颜色。`themeVariables`、`fontFamily` 和公共主题不接受围栏配置覆盖。
- `diagram-svg.ts` 对已净化的 SVG 设定固有尺寸和为全部内置图补统一画布（`info` 使用固定尺寸），并处理 v13 的流程图 / 块图内联箭头、流程图圆角与点线、各图 2px 轮廓和 Sankey 配色；C4 输出补上缺失的 `xlink` 命名空间。修饰失败时退回引擎原图。主题、节点类名和默认色适配 Mermaid 13.0.0，升级时须核对[全类型示例](<example.md>)。
- `diagram-mermaid.ts` 是 Mermaid 引擎适配器，唯一导出 `renderSvg(request, isActive)`。它负责惰性导入、检测类型、按类型 / 亮暗 / 字体重建配置并 `initialize`、调用 `render(id, code)`，再执行 SVG 后处理。v13 的 `render` 不需要容器或临时 DOM 节点，适配器也不再接收 `signal`、`mount`。仅当 `type`、`dark`、`fontFamily` 都与上次初始化一致时跳过重复的 `initialize`，因此依赖 `DiagramRenderer` 的串行约束和这个适配器是唯一初始化调用方。v13 导入完整入口即注册内置检测器，不再有 v12 的启动 `initialize`；已开始的 `mermaid.render` 不可取消。
- `DiagramEnvironment` 在插件激活时统一订阅一次 `theme/change`。按 DSH `0.3.0-rc.3` 的快照契约，仅在亮暗模式或 `fontFamilies.text` 改变时发布新快照；快照携带 `fontFamily`，字体为空或缺失时回退到 `sans-serif`，不再从 DOM 读取计算样式。图表颜色完全由统一主题提供，宿主颜色覆盖不再触发重绘。图表未使用宿主字号设置，代码和终端字体也不触发重绘。旧宿主缺少字体字段时退回比较宿主版本号 `revision`。不轮询 CSS，不监听独立的 Web 字体下载。
- 每个围栏只创建自己的 `DiagramSession` 并把它绑定到共享渲染器；不持有独立的渲染器，也不渲染临时测量节点或向 `body` 追加节点。共享队列选中任务后直接调用引擎；已开始的计算仍须等引擎结束。
- 所有围栏共享 `DiagramRenderer` 的 Mermaid 串行队列。首次出图和后续替换都在队列外等待图片解码，成功后才以 `ready` 交付 `{ value, release() }`。交付前取消或解码失败由渲染器回收；交付后由单图会话回收。预览和放大浮层用 `failDisplay(artifact)` 反馈展示失败，过期产物的事件会被忽略。

## 接入与限制

- 原接入基线为 DSH `0.2.2-rc.5`；此次按[插件 UI 规范](<../docs/ui-guidelines.md>)参照 `0.3.0-rc.2` 的代码工具栏、图片浮层和缩放控件，已核对该版本的 Chat fence slot 契约。接口核对不代表已在该版本安装或完成视觉验收。
- 不导入 DSH 内部 UI 组件，不使用 React Fiber、MutationObserver、独立 React root 或 DOM 代码块扫描。
- 旧版本的 `scope: 'preview'` 配置已移除；本版本始终仅作用于 Chat。
- 图表是静态图片，不支持 Mermaid 交互回调；Mermaid 在浏览器中测量文本并直接返回 SVG 字符串，不需要容器或临时 DOM 节点，最终以图片展示。
- 已开始的 Mermaid 渲染不可中断；没有硬超时，若第三方渲染挂起，会阻塞串行队列。固定缩放范围为 10%–800%，适应窗口可低于 10%。
- Mermaid 13 的 ELK 布局、HTML 标签、图标、数学公式等改为可选插件，本插件没有注册它们。`flowchart-elk` 会按内置分层布局渲染，并在 v13 的 `render()` 结果中返回 `ELK_NOT_INSTALLED` 警告（当前不展示警告）。
- 共享两组 `IntersectionObserver`，按帧合并可见与附近通知。预加载距离按观察器创建时窗口高度上下各约一屏，嵌套滚动区在不支持 `scrollMargin` 的浏览器中可能缩小预加载范围；无观察器时回退为立即排队。单张复杂图仍可能短暂占用 UI 线程。
- Mermaid 依赖仍打包在一个 Client 产物中，不宣称已实现网络级懒加载。
- 原生 Desktop 拖拽命中、模态焦点、真实图形效果及亮暗主题视觉，需要在 DSH 中实测；静态测试不替代这些验证。

## 构建与检查

通用方法见 [仓库测试指南](<../docs/testing.md>)，验证结果可按 [验收模板](<../docs/templates/test-report.md>) 记录。

```sh
npm run typecheck
node build.mjs
node --check dist/index.js
node --check dist/client.js
node --test --test-timeout=5000 test/*.test.ts
npm run test:browser   # 需要 Chrome；可用 CHROME_PATH 指定路径
```

生产源码位于 `src/` 的 `.ts` / `.tsx` 文件，测试同样使用 TypeScript（`.test.ts` / `.browser.ts`）。`node build.mjs` 分别生成 `dist/index.js`（Host）和 `dist/client.js`（Client）；`dist/` 不纳入 Git，修改源码后须先重新构建再测试产物、安装或更新插件。当前在 Node 26.12 下由原生类型剥离直接执行 `.ts` 测试；`npm run typecheck` 使用 TypeScript 5.9.3 做 strict 检查。

测试覆盖主题配置、渲染队列、单图生命周期、缩放（含超长图的滚轮方向和比例显示）、适配器初始化复用，以及构建产物的惰性模块注册 smoke test。

- 主题测试使用已安装的 Mermaid 覆盖全部 24 个检测器 ID，经 `prepare()` 的解析结果核对亮暗 token、专属变量、字体、安全限制和显式样式。它们不验证浏览器中的 SVG、字体和 CSS 最终效果。
- 浏览器 smoke 测试用无头 Chrome 和真实 Mermaid 引擎把示例中的全部图在亮暗模式各渲染一次，验证最终 SVG 的画布、固有尺寸、宿主字体、无内嵌 `<style>`、内联箭头（流程图为开口折线且无剩余实心三角）以及 2px 箭头描边；没有 Chrome 时跳过，不替代 DSH 宿主内的视觉验收。
- 适配器浏览器测试用无头 Chrome 和真实 Mermaid，统计 `initialize` 调用次数，验证相同类型 / 亮暗 / 字体的连续渲染复用配置，类型、主题或字体改变后重新初始化，旧环境快照的请求被拒绝。没有 Chrome 时跳过。

- 行为测试直接导入生产模块，替换外部引擎、图片解码和 URL 分配器，用虚拟时钟和受控 Promise 验证节流、合并、最终复用、多图隔离、串行、取消、失败恢复、A→B→A 过期结果、订阅重入、URL 所有权、卸载及缩放；不使用 sleep 或伪 DOM。
- 视口测试注入受控的观察通知、帧和让步信号，验证百图批量排队、优先级变化、取消与重入、观察器清理及降级；不代表真实布局、绘制时机或耗时。
- 环境与产物测试验证共享订阅、相关设置过滤、解码期间的环境替换、不同图解码与引擎计算互不阻塞，以及相同内容的不同产物不会误触展示失败。
- 构建 smoke test 仅执行 module-loader 外壳，核对模块身份、聊天 slot 字符串与版本；不执行 factory 或挂载 UI。
- 不再用源码正则锁定 Hook、变量名、CSS 或 dialog 的具体写法，也不为凑 100% 覆盖率测试非生产 URL adapter 的重入、抛错等组合。UI fallback 接线、原生 dialog/焦点/滚轮等仍须在宿主验证。

可用 `npm run test:coverage` 查看核心模块覆盖率；覆盖率只限定这些模块，不代表整个 Client 或 Mermaid 引擎。删除低价值测试不改生产代码，也不宣称源码 smoke test 能代替 UI 验收。

浏览器适配仍负责真实 Mermaid 调用、SVG 序列化和图片显示。上述单元测试不证明真实 SVG 视觉、DOM/焦点/滚轮或 DSH 集成成功。测试不改变 profile 或文档预览；真实 Mermaid 渲染与 DSH 中的加载情况需要单独验收。

安装/更新使用 DSH Plugins → Add plugin 选择本目录，或由受授权的 `plugin_manager.install_bundle` 安装。更新已安装包可能需要重启 DSH，再刷新原页面；不能仅凭同名 slot 注册推断新代码已生效。

## 示例

将 [示例](<example.md>) 中的 Mermaid 围栏放到聊天消息中验证。仅在右侧打开该文件不会触发本插件。

多图验收：分别从底部和历史阅读位置切回长会话，核对滚动恢复、源码切图时的位置、滚动和点击响应。观察只读诊断 `MarkdownMermaid.status`：远处未激活图应为 `deferred`，靠近后应进入 `loading` 或直接完成，已完成图滚回后仍为 `ready`。连续切换会话、切换主题、渲染中用键盘操作源码，检查旧图、焦点和错误提示。

宿主验收时让普通代码块和两张图相邻：在亮暗主题、窄消息列和 200% 缩放下对比标题与图标位置；用键盘在一张图上往返源码与预览，确认另一张图不变。分别从图形和放大按钮打开浮层，检查缩放、选项焦点、滚动和退出；切换主题或替换图表后不应留下旧图或遮罩。另用无效语法验证失败时仍可复制原文。
