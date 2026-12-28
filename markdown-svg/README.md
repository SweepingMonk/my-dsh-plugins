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

流式输出期间，跳过明显未完成的片段。候选图片由浏览器加载，成功后就地显示，无需等整条回复结束。失败时先保留原生源码，流式结束后再提示。后续正文、围栏末尾空白和消息结束不会重建同一实例的有效图片（超限除外）。若内容被改写，旧预览立即让位给新内容。

右上角切换源码或放大；点击图形也能打开浮层。底部调整比例，点击百分比选择适应窗口或原始大小。滚动平移，Ctrl/⌘ + 滚轮缩放；Esc 收起选项、退出浮层。透明区域以棋盘底衬显示，不改写图形配色。复制使用宿主的原始代码块。

## 图片模式与限制

- `image.ts` 对常见的 `<svg>` 根标签补缺失的 `xmlns`。先用脱离页面的 `Image` 加载编码后的 `data:` 图片并取得固有尺寸；再将它作为固定 SVG 外壳的 `<image>`，只给外壳创建 Blob URL。即使外壳作为文档打开，内图仍处于图片上下文。两次加载都成功后才交付；`preview.ts` 管理每个围栏的请求和资源。内联预览与放大共用同一 URL，替换、失败或卸载时释放。
- 不把原文插入宿主 DOM，不解析内部元素或 CSS，也不净化原文。脚本、回调和外部引用的限制依赖浏览器的 SVG 图片模式，不再因为出现这些语法就拒绝整张图。滤镜、蒙版、CSS 和声明式动画等以浏览器对嵌套图片的支持为准，可能被忽略或与独立文档不同。图片加载成功不保证所有内容可见，更不表示可以安全地单独打开原始文件。宿主需允许 `data:` 与 `blob:` 图片。
- 固有尺寸和「原始大小」以浏览器为准。不再从 `viewBox` 推算像素尺寸或提取 `<title>`。只给 `viewBox="0 0 1200 600"` 的图片在 Chrome 中可能是 300 × 150；需要特定预览大小时请显式写 `width` 和 `height`。
- 源码上限为 100,000 个 UTF-16 代码单元（含外围空白）。加载后检查固有尺寸：每边不超过 16,384 像素，总计不超过 3,200 万像素。不再限制元素数、嵌套深度、引用展开或样式复杂度，尺寸检查也不能限制加载过程中的资源开销。

## 构建和验收

在 `markdown-svg/` 中执行（仅在获准且缺依赖时使用 `pnpm install --frozen-lockfile --ignore-scripts`）：

```sh
npm run typecheck
node build.mjs
node --check dist/index.js
node --check dist/client.js
node --test --test-timeout=5000 test/*.test.ts
```

构建会从 `src/index.ts` 和 `src/client.tsx` 分别生成 `dist/index.js` 和 `dist/client.js`。`test/image.browser.ts` 独立于 Node 测试。先用 esbuild 打包该模块，再在隔离的空白测试页中执行并调用 `await checkImages()`，验证真实图片像素、尺寸、加载失败以及外壳作为文档时的隔离。仅在浏览器已拦截测试域名时传入 `checkImages(测试域名)`，并在请求记录中核实没有发出 `/style` 和 `/picture` 请求。

在 DSH 插件管理页添加本目录。让同一回复先输出上方示例，再输出长文和第二张图；检查首图在后文生成时可见，切换源码后不会被消息结束重置。另测无效源码延后报错、缩放、焦点、窄屏和亮暗主题。`MarkdownSvg.status` 的 `streaming` 来自宿主；围栏的 `imageLoaded` 表示内图与外壳都已预加载且固有尺寸有效，不证明屏幕上的视觉效果或交互正确。核心测试不代替真实宿主验收。
