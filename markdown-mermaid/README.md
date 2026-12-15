# Chat Mermaid

本地 DSH 插件，通过 `conversation.chat.markdown.fence` 的 `mermaid` layer 渲染聊天图表。仅作用于 Chat 流中的带语言围栏（包括使用该出口的展开推理内容）；不注册、替换或增强右侧文档预览。

## 行为

- 仅识别明确标记为 `mermaid` 的围栏；`text` 等其他语言保持原状。
- `streaming` 为 true 或内容为空时直接显示宿主提供的 `children`，消息结束后生成图形，不使用静默计时器猜测结束。
- 加载、失败或超过 50,000 字符时保留原生代码块；有引擎错误信息时可展开“错误详情”。成功后显示图形，右上角的“查看源码”原位切换到宿主代码块，保留宿主复制、换行等操作。点击“返回预览”复用当前渲染结果，不再同时展开图形和源码。
- SVG 以 Blob URL 的静态 `<img>` 展示。Mermaid 使用 `securityLevel: 'strict'`、`htmlLabels: false`、50,000 字符及 500 条边上限，不启用点击回调。
- 点击图形或右上角的“放大预览”进入看图浮层，默认适应窗口。底部的 − / ＋ 调整缩放，点击比例可选择“适应窗口”或“原始大小”。滚动平移，Ctrl/⌘ + 滚轮缩放。Esc 先收起打开的比例选项，再按一次退出；右上角关闭键或点击遮罩也可退出，关闭后焦点回到触发控件。
- 原生模态 dialog 保留在插件组件树内，不向 body 添加 portal；沿用 Desktop 顶部安全间距和拖拽排除。
- 图表颜色、字体继承宿主；主题快照变化后重新渲染。Mermaid 串行运行，过期排队任务跳过，旧结果不会覆盖新图，替换/卸载回收 Blob URL。

## 接入与限制

- 原接入基线为 DSH `0.2.2-rc.5`；此次按[插件 UI 规范](<../docs/ui-guidelines.md>)参照 `0.3.0-rc.2` 的代码工具栏、图片浮层和缩放控件，已核对该版本的 Chat fence slot 契约。接口核对不代表已在该版本安装或完成视觉验收。
- 不导入 DSH 内部 UI 组件，不使用 React Fiber、MutationObserver、独立 React root 或 DOM 代码块扫描。
- 旧版本的 `scope: 'preview'` 配置已移除；本版本始终仅作用于 Chat。
- 图表是静态图片，不支持 Mermaid 交互回调；Mermaid 渲染过程会在插件自己的隐藏容器内临时构建 SVG，最终以图片展示。
- 已开始的 Mermaid 渲染不可中断；没有硬超时，若第三方渲染挂起，会阻塞串行队列。固定缩放范围为 10%–800%，适应窗口可低于 10%。
- Mermaid 依赖仍打包在一个 Client 产物中，不宣称已实现网络级懒加载。
- 原生 Desktop 拖拽命中、模态焦点、真实图形效果及亮暗主题视觉，需要在 DSH 中实测；静态测试不替代这些验证。

## 构建与检查

通用方法见 [仓库测试指南](<../docs/testing.md>)，验证结果可按 [验收模板](<../docs/templates/test-report.md>) 记录。

```sh
node build.mjs
node --check client.js
node --test --test-timeout=5000 test/*.test.mjs
```

共 34 项测试：渲染队列 11、单图生命周期 17、缩放 5（含超长图的滚轮方向和比例显示），以及构建产物的惰性模块注册 smoke test 1。

- 行为测试直接导入生产模块，只替换外部引擎和 URL 分配器，用受控 Promise 验证串行、取消、失败恢复、A→B→A 过期结果、订阅重入、URL 所有权、卸载及缩放；不使用 sleep 或伪 DOM。
- 构建 smoke test 仅执行 module-loader 外壳，核对模块身份、聊天 slot 字符串与版本；不执行 factory 或挂载 UI。
- 不再用源码正则锁定 Hook、变量名、CSS 或 dialog 的具体写法，也不为凑 100% 覆盖率测试非生产 URL adapter 的重入、抛错等组合。安全配置形状、UI fallback 接线、原生 dialog/焦点/滚轮等不再有静态断言保障，不能认为它们已由核心行为测试替代。

可用 `npm run test:coverage` 查看核心模块覆盖率；覆盖率只限定这些模块，不代表整个 Client 或 Mermaid 引擎。删除低价值测试不改生产代码，也不宣称源码 smoke test 能代替 UI 验收。

浏览器适配仍负责真实 Mermaid 调用、CSS 取色、SVG 序列化和图片显示。上述单元测试不证明真实 SVG 视觉、DOM/焦点/滚轮或 DSH 集成成功。本轮不连接本地浏览器，不改变 profile 或文档预览。

安装/更新使用 DSH Plugins → Add plugin 选择本目录，或由受授权的 `plugin_manager.install_bundle` 安装。更新已安装包可能需要重启 DSH，再刷新原页面；不能仅凭同名 slot 注册推断新代码已生效。

## 示例

将 [示例](<example.md>) 中的 Mermaid 围栏放到聊天消息中验证。仅在右侧打开该文件不会触发本插件。

宿主验收时让普通代码块和两张图相邻：在亮暗主题、窄消息列和 200% 缩放下对比标题与图标位置；用键盘在一张图上往返源码与预览，确认另一张图不变。分别从图形和放大按钮打开浮层，检查缩放、选项焦点、滚动和退出；切换主题或替换图表后不应留下旧图或遮罩。另用无效语法验证失败时仍可复制原文。
