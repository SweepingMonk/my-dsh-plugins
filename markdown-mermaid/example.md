---
title: Mermaid 预览示例
---

# Markdown + Mermaid

把以下围栏放入聊天消息验证；右侧文档预览不受插件影响。聊天普通 Markdown、**加粗**、表格和代码块仍由宿主输出。

## 流程图

```mermaid
flowchart LR
    A[打开 Markdown] --> B{包含 Mermaid?}
    B -->|是| C[直接显示图表]
    B -->|否| D[正常显示正文]
```

## 时序图

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as Markdown 预览
    U->>P: 打开文件
    P-->>U: 渲染 Mermaid 图表
```

## 引用里的图表

> 聊天 fence slot 按语言分发，嵌在引用、列表里的 Mermaid 围栏也应渲染：
>
> ```mermaid
> graph TD
>     Q[引用内] --> R[也能渲染]
> ```

| 功能 | 状态 |
| --- | --- |
| 图表 | 自动渲染 |
| 源码 | 可展开查看 |
| 非 mermaid 围栏 | 保持代码形态 |

```js
console.log('普通代码块照常有高亮和复制按钮');
```

## 应当保持代码形态

用 `text` 围栏写的 Mermaid 源码不会被替换：

```text
flowchart LR
    A --> B
```

## 错误降级

以下故意写错，用来验证错误不会影响正文：

```mermaid
not-a-valid-diagram
```

**本段仍应正常显示。**
