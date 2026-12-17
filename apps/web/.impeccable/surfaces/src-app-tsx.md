---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/styles/tokens.css","src/styles/app.css","src/screens/Decks.tsx","src/screens/ReviewCharts.tsx","src/screens/Review.tsx"]
---

# 温故 Web
Operate. 学习者在电脑前集中复习，也会在通勤和睡前用手机短时间复习。明亮环境用暖纸底，低光环境用炭黑底。产品目标和边界见 [产品说明](../../../../docs/product.md)。

## Direction contract
**THESIS** 打开首页先看今日新卡、学习中、复习中三类待学张数，按空格开始学习。卡组紧接在任务之后，纯文字名称与三列数字按行对齐。复习预测和复习历史在统计页分开展示。
**OWN-WORLD** 暖纸、墨色、朱印，系统无衬线字体。卡组名使用纯文字，不加学科图标或插画。
**STORY** 先看今日任务，可直接学习或选择卡组。揭晓保持题面静止，作答后更新剩余队列。
**FIRST VIEWPORT** 桌面顶部居中显示主导航，主操作和三个队列同组，下方直接列出卡组。手机底部切换，复习隐藏外壳，左上只保留一处返回。
**LAYOUT** 参照 DESIGN.md 与 design-system.html。布局由父容器负责，4px 刻度通过关系变量分配。嵌套组内比组间紧密，只有独立容器设置内边距。
**FORM** seed: none (pinned) — 浅色使用暖纸底，深色使用雾面炭灰底。卡片统一使用温故排版。
**FINISH** 对照浅色与深色、桌面与手机的实际界面，检查导航、返回和复习流程，保持设计规范与实现一致。
