---
title: Mermaid 预览示例
---

# Markdown + Mermaid

把以下围栏放入聊天消息验证；右侧文档预览不受插件影响。聊天普通 Markdown、**加粗**、表格和代码块仍由宿主输出。

## 流程图

亮暗主题分别查看：普通矩形应有圆角、箭头开口，字体跟随宿主。节点宽度由 Mermaid 决定。

```mermaid
flowchart LR
    Client --> Service --> Database
```

对照直接绘制和嵌套绘制的轮廓：普通矩形、圆角矩形、胶囊、菱形、六边形、双圈的内外圈和连线应同粗。第二张图的纯文字不应出现边框，最后一个文档应保留 4px 粗边。

```mermaid
flowchart LR
    A[普通矩形] --> B(圆角矩形) --> C([胶囊形])
    D{菱形} --> E{{六边形}} --> F(((双圈)))
```

```mermaid
flowchart LR
    A@{ shape: text, label: "纯文字" }
    B@{ shape: tri, label: "三角形" }
    C@{ shape: doc, label: "文档" }
    D@{ shape: doc, label: "粗边" }
    A --> B --> C --> D
    style D stroke-width:4px
```

分组与样式：青绿分组、菱形判断、普通矩形与默认连线的描边应同为 2px。检查中英文换行、虚线、显式节点色和双向箭头的颜色。

```mermaid
graph TB
    subgraph API[请求处理]
        A["Client<br/>客户端"] <--> B[Service]
        B --> C{命中缓存？}
    end
    C -->|是| D[返回结果]
    C -.->|否| E[(Database)]
    E --> D
    classDef success fill:#E6F2E9,stroke:#568264,color:#245B38
    class D success
    style E stroke:#BC8C47,stroke-width:2px
    linkStyle 0 stroke:#508CBA,stroke-width:2px
```

圆头、叉头、粗线和无箭头虚线应保持不同含义：

```mermaid
flowchart LR
    A o--o B x--x C ==> D -.- E
```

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

## 其他内置图表

以下各例沿用宿主字体和统一的亮暗配色；它们使用 Mermaid 原生布局，可以分别对照浅色与深色主题。

### 类图

```mermaid
classDiagram
    class Animal {
        <<abstract>>
        +String name
        +eat() void
    }
    class Dog {
        +bark() void
    }
    Animal <|-- Dog
```

棒棒糖接口也沿用同一套描边颜色：

```mermaid
classDiagram
    class Service
    class Logger {
        <<interface>>
    }
    Logger ()-- Service
```

### 状态图

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Running: start
    Running --> Idle: stop
    Running --> [*]
```

### ER 图

```mermaid
erDiagram
    CUSTOMER ||--o{ ORDER : places
    CUSTOMER {
        string id
        string name
    }
    ORDER {
        string id
        int total
    }
```

### 甘特图

```mermaid
gantt
    title 项目计划
    dateFormat YYYY-MM-DD
    section 需求
    调研 :a1, 2024-01-01, 5d
    评审 :after a1, 3d
    section 开发
    实现 :a2, after a1, 10d
```

### 饼图

```mermaid
pie showData
    title 浏览器占比
    "Chrome" : 62
    "Safari" : 21
    "Firefox" : 12
    "Edge" : 5
```

### 用户体验旅程图

```mermaid
journey
    title 用户体验旅程
    section 登录
      打开页面: 5: 用户
      输入凭据: 3: 用户
      验证身份: 4: 用户, 系统
    section 使用
      浏览内容: 4: 用户
      提交操作: 4: 用户
```

### 象限图

```mermaid
quadrantChart
    title Plan evaluation
    x-axis Low Cost --> High Cost
    y-axis Low Benefit --> High Benefit
    quadrant-1 High Benefit Low Cost
    quadrant-2 High Benefit High Cost
    quadrant-3 Low Benefit High Cost
    quadrant-4 Low Benefit Low Cost
    Plan A: [0.7, 0.6]
    Plan B: [0.3, 0.8]
```

### Git 图

```mermaid
gitGraph
    commit id: "init"
    branch develop
    checkout develop
    commit id: "feature"
    checkout main
    merge develop
    commit id: "release"
```

### 需求图

```mermaid
requirementDiagram
    requirement test_req {
        id: 1
        text: The system must support rendering
        risk: high
        verifymethod: test
    }
    element test_entity {
        type: simulation
    }
    test_entity - satisfies -> test_req
```

### C4 系统上下文图

```mermaid
C4Context
    title 系统上下文
    Person(user, "用户", "使用系统")
    System(system, "核心系统", "提供业务能力")
    Rel(user, system, "使用")
```

### 思维导图

```mermaid
mindmap
    root((核心系统))
      客户端
        Web
        Mobile
      服务
        API Gateway
        业务服务
      存储
        MySQL
        Redis
```

### 时间线图

```mermaid
timeline
    title 项目里程碑
    section 第一季度
      一月 : 需求分析
      二月 : 原型设计
    section 第二季度
      四月 : 开发
      六月 : 发布
```

### Sankey 图

```mermaid
sankey-beta
    A,B,10
    A,C,5
    B,D,7
    C,D,4
```

### XY 图

```mermaid
xychart-beta
    title "访问量"
    x-axis [Q1, Q2, Q3]
    y-axis "数量" 0 --> 100
    bar [45, 70, 60]
    line [40, 75, 65]
```

### 块图

```mermaid
block-beta
    columns 3
    a["采集"] b["处理"] c["存储"]
    d["展示"]:2 e["告警"]
    a --> b --> c
```

### 数据包图

```mermaid
packet-beta
    title 数据包
    0-15: "源端口"
    16-31: "目的端口"
    32-63: "序列号"
```

### 看板

```mermaid
kanban
    todo[待办]
      t1[调研]
      t2[设计]
    doing[进行中]
      t3[开发]
    done[完成]
      t4[发布]
```

### 雷达图

```mermaid
radar-beta
    title 性能评估
    axis a["可用性"], b["性能"], c["成本"], d["扩展性"], e["安全"]
    curve current["当前"]{85, 70, 60, 75, 80}
    curve target["目标"]{95, 85, 70, 90, 95}
    max 100
```

### 架构图

```mermaid
architecture-beta
    group api(cloud)[API]
    service server(server)[Server] in api
    service db(database)[Database] in api
    server:R -- L:db
```

### 矩形树图

```mermaid
treemap-beta
    "产品"
      "移动端": 60
      "桌面端": 40
```

### 引擎信息

```mermaid
info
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
