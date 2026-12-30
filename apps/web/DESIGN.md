---
name: 温故 Web
description: 暖纸与炭灰两套阅读底色，朱印标记当前位置。
colors:
  bg: "#f6f6f4"
  surface: "#ffffff"
  ink: "#1c1c1a"
  muted: "#55544f"
  line: "#e6e5e1"
  line-strong: "#cfcec9"
  accent: "#b84222"
  again: "#b54139"
  hard: "#895917"
  good: "#276e52"
  easy: "#3d699e"
  tea: "#845127"
typography:
  wordmark:
    fontFamily: '"Allo Friendly", system-ui, sans-serif'
    fontSize: "20px"
    fontWeight: 620
  metric:
    fontSize: "22px"
    fontWeight: 620
    lineHeight: 1.3
  metric-compact:
    fontSize: "18px"
    fontWeight: 620
    lineHeight: 1.3
  chart-title:
    fontSize: "18px"
    fontWeight: 600
  chart-label:
    fontSize: "13px"
  queue:
    fontSize: "56px"
    fontWeight: 600
  title:
    fontSize: "26px"
    fontWeight: 650
    lineHeight: 1.32
    letterSpacing: "-0.018em"
  section:
    fontSize: "18px"
    fontWeight: 620
    lineHeight: 1.3
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif'
    fontSize: "15px"
    lineHeight: 1.55
  ui:
    fontSize: "14px"
    fontWeight: 500
  meta:
    fontSize: "13px"
  card:
    fontSize: "19px"
    lineHeight: 1.7
rounded:
  sm: "6px"
  md: "8px"
  lg: "14px"
spacing:
  label: "4px"
  actions: "8px"
  field: "12px"
  group: "16px"
  panel: "24px"
  section: "32px"
  gutter: "48px"
  panel-inset: "24px"
  tree-indent: "24px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    rounded: "{rounded.md}"
    typography: "{typography.ui}"
    height: "38px"
    padding: "0 16px"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    height: "38px"
    padding: "0 16px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    height: "38px"
    padding: "0 16px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 12px"
  nav-current:
    textColor: "{colors.accent}"
    height: "56px"
    padding: "0 16px"
  visual-toggle:
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    height: "28px"
    padding: "0 8px"
  summary:
    textColor: "{colors.ink}"
    typography: "{typography.queue}"
  rating:
    textColor: "{colors.ink}"
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: "52px"
    padding: "0 8px"
---

# Design System: 温故 Web

## Overview

**温故 Web 设计系统 · 第一版**

参考 [GitHub Primer 的尺寸与布局变量](https://primer.style/product/primitives/size/) 和 [Stack](https://primer.style/product/components/stack/)。沿用温故的组件、颜色和断点。间距、字号及控件尺寸由 [tokens.css](src/styles/tokens.css) 定义，主题运行值由 [theme.ts](src/lib/theme.ts) 提供。[组件实例](design-system.html) 通过 Web 的 Vite 开发环境打开，直接读取应用样式。实例只使用示例数据。

打开首页先看今天一共要学多少张，再看它在新卡、学习中、复习中之间怎么分，按空格开始学习。卡组紧接在任务之后，名称与三列数字按行对齐。点卡组名进入卡组页，和 Anki 桌面版的概览页一样，按空格开始学这个卡组。复习预测和复习历史在统计页分开展示。

进入复习后，主导航退场。题目留在原位，答案在分隔线下展开，手指或视线只需在底部从揭晓移到评分。

**Key Characteristics:**

- 暖纸与雾面炭灰两套底色。
- 等宽数字对齐，茶褐色横条展示到期卡片数，五级圆点热力图展示复习次数。
- 朱印标记当前位置，墨色承载主操作。

## Colors

浅色值见页首。深色由 `src/lib/theme.ts` 同时传给应用和卡面，分别使用 `--c-*` 和 `--wg-*`。

### Primary

- **朱印**（深色 #f18a6a）标记品牌、当前导航、键盘焦点和热力图中的今天。

### Secondary

- **砖红、赭黄、松绿、灰蓝**依次对应重来、困难、良好、简单。评分色只在交互时显示。三类队列沿用 Anki 的习惯，用灰蓝、砖红、松绿（`--c-newc`、`--c-learn`、`--c-review`，混入 20% 纸面色，即 `--q-mark`）标在比例条、圆点和表头上，所有页面的数字和标签保持墨色或灰色。卡组和笔记类型不分配装饰色。队列统一叫"新卡、学习中、复习中"。

### Neutral

- **纸面与墨色**在深色下切换为炭灰底（#18191c）、卡面（#1f2024）和浅墨字（#e4e2dc）。卡面直接使用主题的 surface 色。

### Named Rules

**队列识别。** 颜色圆点、标签顺序、列位置和数字对齐共同说明所属队列，颜色不单独承担含义。热力图用五级明度表示学习量。

## Typography

中英文界面共用系统无衬线字体栈，英文品牌字标用 Allo Friendly。数字启用 tabular-nums，快捷键与代码用等宽字体。

### Hierarchy

- **Title / Section** 页面标题与卡组分区标题在窄屏分别缩至 24px、17px。
- **Body / UI / Meta** 正文、控件、补充信息逐级缩小。应用正文使用 15px，控件 14px，说明 13px。今日待学总数宽屏 56px，中屏 48px，窄屏 44px，"张待学习"与数字基线对齐。三类队列的数字跟正文同大（15px）。
- **Card** 卡面基准字号随用户设置缩放。普通问答题面为基准的 1.24 倍，短题为 2.05 倍。

## Layout

桌面主导航在顶部，手机主导航在底部。首页、卡组页、制卡、统计和设置共用一个单栏宽度（`.page` 最大 920px，含左右页边），标题左边线在切换页面时不动；笔记页是三栏（最大 1500px）：左侧筛选栏，中间列表，右侧笔记。窗口不超过 1100px 时筛选栏收进“筛选”对话框，不超过 860px 时笔记单独成页。卡组页沿用首页的今日学习面板和卡组表，面板底部放学习计划和导出，子卡组用与首页相同的分列表格。首页面板底部也有学习计划入口：只有一个卡组时直接打开它的计划并写出今日上限，多个卡组时展开顶层卡组列表。卡组表的零值写 0。学习计划对话框按变动频率分层，和 Anki 卡组选项一致：目标记住率是 70%–99% 的滑块，单独放在最上面；下面的每日上限分“每天 | 仅今天”两个标签页，打开时停在当前生效的那一页。今天调整过时“仅今天”上有小圆点，每天页底部写出今天的临时上限和撤销入口。宽屏（>760）今日学习放在共同纸面里，分四行：标题和日期；左侧待学总数、右侧开始学习按钮，两者底边齐平；占满宽度的比例条，按三类队列的张数分段，空队列不画，今天已完成的卡接在最后画成灰色（墨色按 30% 混进纸面，`[data-queue="done"]`）；带圆点的图例，“已完成”排在最后。图例里为零的队列降到 55% 不透明度。窄屏去掉外框，日期靠右，按钮移到图例下方并占满宽度。卡组列表与今日任务共用左右对齐线。列表内只有名称列随树深度缩进，数字列始终右对齐。空间不足时允许队列移到名称下方，顺序和文字标签不变。数字不在中间断行；手机上卡组名最多显示两行。

统计页"今天"在没有复习时只显示一句说明，不放三个 0。复习预测里的"今天待学"与首页同口径（新卡、学习中和上限内的复习），逾期和超出上限的张数用小标签另写。复习历史热力图的行固定为周一到周日，列按自然周排，窗口前后不足一周的格子留空。"到期安排"只给今天和未来 30 天，七天的数字见复习预测，柱状图按实际像素绘制，今天用茶褐色。统计页把从明天起的七天预测和截至今天的近 28 周复习记录分开。前者按卡片张数，后者按实际作答次数。两者独立处理空状态，支持指针、触屏和方向键查看单日值。卡面正文最宽 40em，视口不超过 560px 时基准字号为 17px。

### 间距与分组

**基础刻度 → 关系 → 组件。** 用 `--space-n` 表示 4 × n CSS 像素。先选关系变量，只有跨组件复用或随断点独立变化时才引入组件变量。例如今日队列间距 `--queue-gap` 引用 `--gap-panel`，宽屏取 `--space-6`，窄屏取 `--space-4`。Primer 的 condensed、normal、spacious 三档间距对应 8、16、24px。温故额外保留 4、12、32px，用于更细的标签、字段和区段关系。

4px 约束用于布局留白、内边距、缩进和同级间距。字号、控件自身高度、线宽、轮廓偏移、字形光学对齐和系统安全区独立处理。容器随宽度增长，弹性剩余空间无需取整。

| 关系 | 变量 | 桌面 | 手机 |
| --- | --- | ---: | ---: |
| 标签与数值、标题与说明 | `--gap-label` | 4px | 4px |
| 图标与文字、同组按钮 | `--gap-inline` | 8px | 8px |
| 相邻字段 | `--gap-field` | 12px | 12px |
| 平级内容组 | `--gap-group` | 16px | 12px |
| 面板内独立分组 | `--gap-panel` | 24px | 16px |
| 概览与卡组等独立区段 | `--gap-section` | 32px | 24px |

### 格式塔原则与嵌套

- **接近性**。先把属于同一项的内容连成组，再分隔平级组。在同一方向上，组内间距小于组间间距。首页图例里圆点、标签和数字相隔 8px，图例项之间 24px，任务与列表之间 32px。窄屏依次为 8、16、24px。
- **相似性**。同一类元素共享字号、行高、颜色和位置。三种任务用相同数字样式。评分按钮默认同色，交互反馈限于当前项。
- **连续性**。标题、内容与操作区沿用同一条边线。列表按列对齐。展开子卡组只移动名称。表单换行后标签仍跟随各自的输入框。
- **共同区域**。由父容器设置同级 gap，子元素不再叠加外边距。只有新边界才设置 inset。对话框内的字段组继承内容区边线，内部字段不重复加面板内边距。
- **密度**。窄屏相邻字段和平级组均为 12px。两者发生嵌套时，外层独立分组使用 16px 的 `--gap-panel`，保留层级差。

| 布局角色 | 宽屏 >1100 | 中屏 761–1100 | 窄屏 ≤760 |
| --- | ---: | ---: | ---: |
| 页面左右 `--gutter` | 48 | 32 | 16 |
| 页面上沿 `--page-inset` | 40 | 40 | 20 |
| 面板内边距 `--panel-inset` | 24 | 20 | 16 |
| 树每级缩进 `--tree-indent` | 24 | 24 | 16 |
| 下拉选项缩进 `--option-indent` | 16 | 16 | 16 |

### 组合示例

| 场景 | 内层 | 同级 | 外层 |
| --- | --- | --- | --- |
| 今日任务 | 图例圆点、标签和数量用 inline | 图例项用 panel，总数到比例条用 panel | 与卡组用 section |
| 制卡与设置 | 标签、输入、反馈用 label | 邻接输入用 field，完整字段组用 group | 不同设置主题用 section |
| 复习 | 评分名与时间同行用 inline，换行用 label | 四个评分键用 inline | 题面和操作区分开，揭晓前后保持高度 |
| 对话框 | 按钮之间用 inline | 标题与内容用 group | 内容、页脚共用 panel-inset |
| 统计 | 标题与说明用 label | 图例用 inline | 不同统计问题用 section |

检查嵌套时先隐藏边框和背景。若看不出标签属于哪个数字或输入框，先调组内和组间距离。用实际长卡组名、零值、三位数、空列表、键盘焦点和窄屏验证。

## Elevation & Depth

**Shadow Vocabulary** 常驻摘要与列表靠 1px 细线分隔。菜单和对话框使用主题阴影 `--c-shadow`，浅色向下偏移 14px、模糊 36px，深色分别为 16px 和 40px。

## Shapes

小按钮和切换标签用小圆角，常规按钮、输入框和评分键用中圆角。大圆角用于独立浮层。首页不放卡片插画或按学科定制的图标。

## Components

- **Buttons** 主按钮墨底反白，悬停时不透明度为 88%。次操作用描边或透明底，禁用按钮降至 40%。键盘焦点轮廓宽 2px，外移 2px。
- **Inputs** 输入框聚焦后边线转为墨色。账号表单无效字段用砖红色描边。
- **Navigation** 桌面顶栏居中排列卡组、笔记和统计，当前项用朱印色和 2px 底线标记。详情页左上角的返回按钮只写"返回"，来源放在无障碍名称和悬停提示里，返回后恢复列表位置、键盘焦点或搜索选区。制卡和设置靠右，除制卡页本身外每个页面都有制卡入口，从卡组页或筛选了卡组的笔记页进入时默认选中该卡组。开始学习的按钮统一叫"开始学习"。手机底栏图标在文字上方。
- **Shortcuts** 桌面按钮旁显示常用键，按 ? 查看快捷键，设置的复习区段里也有一行"键盘快捷键"可以打开同一个列表，复习时在"⋯"菜单里打开。顶栏不放快捷键图标。输入时保留文字键，Esc 优先处理输入法、菜单和弹窗。触屏和窄屏隐藏内联键帽。
- **Editor** 当前字段显示格式工具，切换时保持其他字段的位置。触屏工具按钮至少 44 × 44px，键盘可用 Alt+F10 进入工具栏。草稿提示明确区分本机保存与仅当前标签页可用。
- **Note filters** 笔记页筛选栏依次列出全部笔记、卡组树（折叠状态与首页共用）、状态（到期、新卡、学习中、复习中、已暂停，有数量时再列已搁置、有旗标和顽固卡）、标签和笔记类型（多于一种时）。每组只选一项，再点一次取消。右侧数量是按该项筛选后的笔记条数。列表每行两行高 64px，状态用文字写在右侧，只有一种笔记类型时不写类型名。
- **Chips** 视觉卡面切换键用文字描述下一步，视觉模式下显示浅朱底。
- **Today** 新卡、学习中、复习中分别映射到 new、learning、review。没有任何卡片时不显示完成提示，改为"还没有卡片"和制卡、导入两个按钮。读取失败时显示原因和重试。只汇总根卡组，避免重复计入子卡组。零任务时去掉总数、比例条和主按钮，换成松绿对勾和一句完成提示（全部学完为"今天的卡片都学完了"，被每日上限截住为"今日计划已完成"），下面一行给出明天预计到期的张数。这一数字只在零任务时查询。比例条和图例在三类队列之后加一项“已完成”：今天答过、已经离开今天队列的卡（不再有今天到期的学习步骤或复习，`DeckNode.doneToday`，含子卡组）。还没开始时不显示这一项，全部学完时只显示完成提示，所以灰色只在学到中途出现。首页不展示学习时长或历史图表。卡组行不放学习按钮，单独学某个卡组走卡组页或"⋯"菜单。
- **Ratings** 四档等宽，默认使用相同的墨色文字、纸面底和边框。悬停、键盘聚焦或按下时，仅当前评分使用对应的文字色和 7% 浅色底。揭晓与评分控件等高等宽，桌面 52px 高、640px 宽，窄屏 60px 高。复习顶栏的三类数量在手机上只留圆点和数字。可隐藏间隔预览。

## Do's and Don'ts

### Do:

- **Do** 让触摸设备的常规按钮至少高 44px。
- **Do** 用 110ms 过渡控件颜色，用 180ms 过渡导航底线。开启减少动态效果时停用过渡与动画。

### Don't:

- **Don't** 给每个卡组行单独加阴影，行间保留 1px 分隔线。
- **Don't** 在揭晓答案时重新居中题面或移回主导航。
