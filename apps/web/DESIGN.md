---
name: 温故 Web
description: 暖纸与炭灰两套阅读底色，朱印标记当前位置。
colors:
  bg: "#f7f6f2"
  surface: "#fffefa"
  ink: "#1d1c19"
  muted: "#514f48"
  line: "#e4e1d9"
  line-strong: "#cdc9bf"
  accent: "#b84222"
  again: "#b54139"
  hard: "#895917"
  good: "#276e52"
  easy: "#3d699e"
typography:
  wordmark:
    fontFamily: '"Allo Friendly", system-ui, sans-serif'
    fontSize: "20px"
    fontWeight: 620
  metric:
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.2
  metric-compact:
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.2
  trend-title:
    fontSize: "16px"
    fontWeight: 600
  trend-label:
    fontSize: "12px"
  queue:
    fontSize: "17px"
    fontWeight: 620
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
  summary: "16px"
spacing:
  gutter: "clamp(16px, 4vw, 48px)"
  actions: "8px"
  summary: "clamp(20px, 2.4vw, 32px)"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    rounded: "{rounded.md}"
    typography: "{typography.ui}"
    height: "38px"
    padding: "0 15px"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    height: "38px"
    padding: "0 15px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    height: "38px"
    padding: "0 15px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 11px"
  nav-current:
    textColor: "{colors.accent}"
    height: "56px"
    padding: "0 16px"
  visual-toggle:
    textColor: "{colors.muted}"
    rounded: "{rounded.sm}"
    height: "28px"
    padding: "0 9px"
  summary:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.summary}"
    padding: "{spacing.summary}"
  rating:
    textColor: "{colors.ink}"
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: "52px"
    padding: "0 8px"
---

# Design System: 温故 Web

## Overview

**Creative North Star: "案头的卡片盒"**

打开卡片盒，先看今天的学习进度和近期复习趋势，再从待学队列开始复习。桌面主导航常驻顶部，手机主导航在底部。按目录查找时，错开的书页标出根卡组，右侧三列对齐各队列的数量。

进入复习后，主导航退场。题目留在原位，答案在分隔线下展开，手指或视线只需在底部从揭晓移到评分。

**Key Characteristics:**

- 暖纸与雾面炭灰两套底色。
- 等宽数字对齐，短期看每日折线，长期看复习热力图。
- 朱印标记当前位置，墨色承载主操作。

## Colors

浅色值见页首。深色由 `src/lib/theme.ts` 同时传给应用和卡面，分别使用 `--c-*` 和 `--wg-*`。

### Primary

- **朱印**（深色 #f18a6a）标记品牌、当前导航、键盘焦点和热力图中的今天。

### Secondary

- **砖红、赭黄、松绿、灰蓝**依次对应重来、困难、良好、简单。新卡、学习中、复习分别复用蓝、红、绿。

### Neutral

- **纸面与墨色**在深色下切换为炭灰底（#18191c）、卡面（#1f2024）和浅墨字（#e4e2dc）。卡面直接使用主题的 surface 色。

### Named Rules

**The Queue Rule.** 队列用文字与颜色共同标识，热力图用五级明度表示学习量。

## Typography

中英文界面共用系统无衬线字体栈，英文品牌字标用 Allo Friendly。数字启用 tabular-nums，快捷键与代码用等宽字体。

### Hierarchy

- **Title / Section** 页面标题与卡组分区标题在窄屏分别缩至 24px、17px。
- **Body / UI / Meta** 正文、控件、补充信息逐级缩小。学习概览的四个数值随屏幕宽度在 24px 到 32px 之间调整。
- **Card** 卡面基准字号随用户设置缩放。普通问答题面为基准的 1.24 倍，短题为 2.05 倍。

## Layout

常规页面最大宽度 1016px，首页 1140px，卡组详情 900px。首页左侧以两行两列显示进度，右侧显示复习趋势。宽度不超过 1000px 时，四项进度排成一行，趋势移至下方。宽度不超过 580px 时，进度恢复两行两列。

宽度不超过 760px 时，概览内边距缩至 18px。队列带标签移至卡组名下，主导航移到底部并预留安全区。卡片按自身视口排版，正文最宽 40em，视口不超过 560px 时基准字号为 17px。

## Elevation & Depth

**Shadow Vocabulary** 常驻摘要与列表靠 1px 细线分隔。菜单和对话框使用主题阴影 `--c-shadow`，浅色向下偏移 14px、模糊 36px，深色分别为 16px 和 40px。

## Shapes

小按钮和切换标签用小圆角，常规按钮、输入框和评分键用中圆角。摘要外框留出更大的圆角。根卡组图标由三张错开的书页构成，悬停或键盘聚焦时展开。

## Components

- **Buttons** 主按钮墨底反白，悬停时不透明度为 88%。次操作用描边或透明底，禁用按钮降至 40%。键盘焦点轮廓宽 2px，外移 2px。
- **Inputs** 输入框聚焦后边线转为墨色。账号表单无效字段用砖红色描边。
- **Navigation** 桌面顶栏居中排列卡组、笔记和统计，当前项用朱印色和 2px 底线标记。详情页左上角的返回按钮显示来源，返回后恢复列表位置、键盘焦点或搜索选区。制卡和设置靠右。手机底栏图标在文字上方。
- **Shortcuts** 桌面按钮旁显示常用键，按 ? 或点击键盘图标查看快捷键。输入时保留文字键，Esc 优先处理输入法、菜单和弹窗。触屏和窄屏隐藏内联键帽。
- **Editor** 当前字段显示格式工具，切换时保持其他字段的位置。触屏工具按钮至少 44 × 44px，键盘可用 Alt+F10 进入工具栏。草稿提示明确区分本机保存与仅当前标签页可用。
- **Chips** 视觉卡面切换键用文字描述下一步，视觉模式下显示浅朱底。
- **Cards** 学习概览展示今日复习次数、新学卡片、学习用时和近 30 天记住率。近 7 天和 30 天用折线展示每日复习次数，28 周用热力图。首次学习前，宽屏用卡片插画占位，窄屏收起插画。
- **Ratings** 四档等宽，默认使用相同的墨色文字、纸面底和边框。悬停、键盘聚焦或按下时，仅当前评分使用对应的文字色和 7% 浅色底。揭晓与评分控件等高，桌面 52px，窄屏 60px。可隐藏间隔预览。

## Do's and Don'ts

### Do:

- **Do** 让触摸设备的常规按钮至少高 44px。
- **Do** 用 110ms 过渡控件颜色，用 180ms 展开书页和导航底线。开启减少动态效果时停用过渡与动画。

### Don't:

- **Don't** 给每个卡组行单独加阴影，行间保留 1px 分隔线。
- **Don't** 在揭晓答案时重新居中题面或移回主导航。
