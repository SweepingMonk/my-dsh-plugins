# Chat SVG

独立的 DSH Client 插件，基于 `0.3.0-rc.2` 的 `conversation.chat.markdown.fence` 扩展点。仅匹配 Chat 的 `svg` 围栏，不处理裸 HTML、`xml`、附件或右侧文档预览，无需安装 Mermaid。

## 使用

让助手在聊天回复中生成标记为 `svg` 的代码块，例如：

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 132">
  <title>山间日出</title>
  <defs>
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#89c9ea"/><stop offset="1" stop-color="#ffe2ae"/>
    </linearGradient>
  </defs>
  <rect width="360" height="132" fill="url(#sky)"/>
  <circle cx="238" cy="64" r="30" fill="#fff5cf"/>
  <path d="M0 88L74 40L162 99L210 75L280 112L360 64V132H0Z" fill="#437e86"/>
  <path d="M0 102Q90 73 188 111T360 78V132H0Z" fill="#195765"/>
</svg>
```

流式输出期间，每个 SVG 文档完整且通过安全校验后即可预览，无需等整条回复结束。不逐笔绘制未完成的图。明显未完成的片段跳过解析，候选内容仍须通过完整 XML 和样式校验。无效内容先保留原生源码，流式结束后再提示原因。后续正文、围栏末尾空白和消息结束不会重建同一实例的有效图片（超限除外）。若内容被改写，旧预览立即让位给新内容。

右上角切换源码或放大；点击图形也能打开浮层。底部调整比例，点击百分比选择适应窗口或原始大小。滚动平移，Ctrl/⌘ + 滚轮缩放；Esc 收起选项、退出浮层。透明区域以棋盘底衬显示，不改写图形配色。复制使用宿主的原始代码块。

## 静态子集与限制

- 使用 `saxes` 解析 XML、`css-tree` 检查样式，只从允许的元素与属性重新生成 SVG，通过 Blob URL 的 `<img>` 显示；原始标记不插入宿主 DOM。替换、失败和卸载释放图片 URL。
- 支持基本几何图形、路径、分组、文字、渐变、裁剪、局部引用及受限 CSS。不支持脚本、事件、外部引用、外部图片、动画、`foreignObject`、滤镜、DTD 和处理指令。无法安全处理时提示原因并保留源码。静态预览不保证原文作为独立文档打开是安全的。
- 根尺寸支持数字、px、100% 或省略。只给 `viewBox` 时按比例推算尺寸，较小图形的长边至少为 240；无尺寸和 `viewBox` 时默认 300 × 150。上限为 100,000 个 UTF-16 代码单元、2,000 个元素、48 层嵌套、每边 16,384 像素、总计 3,200 万像素。另有限制引用展开和样式复杂度的检查。

## 构建和验收

在 `markdown-svg/` 中执行（仅在获准且缺依赖时使用 `pnpm install --frozen-lockfile --ignore-scripts`）：

```sh
node build.mjs
node --check client.js
node --test --test-timeout=5000 test/*.test.mjs
```

在 DSH 插件管理页添加本目录。让同一回复先输出上方示例，再输出长文和第二张图；检查首图在后文生成时可见，切换源码后不会被消息结束重置。另测无效源码延后报错、缩放、焦点、窄屏和亮暗主题。`MarkdownSvg.status` 的 `streaming` 来自宿主；`imageLoaded` 表示已观察到图片加载且固有尺寸有效，不证明视觉效果或交互正确。核心测试不代替真实宿主验收。
