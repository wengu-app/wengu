# 温故 iOS

先安装 Node 24 并在仓库根目录执行 `corepack pnpm install --frozen-lockfile`。在 Xcode 26 或更高版本打开 [Wengu.xcodeproj](Wengu.xcodeproj)，选择共享 Scheme `Wengu` 和系统版本为 26 或更高的 iPhone 或 iPad 模拟器。按 ⌘R 运行，按 ⌘U 执行单测和界面测试。构建阶段自动生成 `wengu.js`，无需启动服务器。

首次启动可以登录温故账号、仅在本机使用，或直接连接自部署服务器并同步。空库可以直接制卡和导入 Anki。账号为空时可以确认复制本机资料。

iPad 支持横竖屏和窗口缩放。首页在宽窗口中并排展示今日复习和卡组，窗口收窄后自动改为上下排列。

## 本机试用

- 首次运行显示默认空卡组。先添加第一张卡片。点「开始复习」学习全部到期卡，或点卡组进入单组复习。
- 轻点题面或「显示答案」后按四档评分，右上角可逐步撤销本轮评分。学习卡按间隔重新到期，复习日从本地时间凌晨 4 点开始。
- 在「卡片」里搜索、点按编辑、左滑暂停或恢复。首页右上角的加号可以制卡和新建卡组。
- 「统计」展示近 16 周的记录和近 30 天的记住率。设置可切换外观并隐藏评分间隔。

资料保存在应用沙盒 Application Support 下的 `library.sqlite`。旧原型的 `demo.json` 不导入、不覆盖。界面测试通过 Debug 参数 `-uiTesting` 或 `-emptyTesting` 使用独立内存库，分别从 24 张新卡或空库开始。

## 接口边界

[MobileEngine.swift](Wengu/MobileEngine.swift) 在独立 actor 中串行调用 JavaScriptCore，提供 SQLite 和随机字节。构建脚本与 Android 共用，调用 [移动端 TypeScript 入口](../../packages/core/src/mobile/index.ts)。原生界面通过 [Library.swift](Wengu/Library.swift) 中的命令和快照传递数据。支持多字段、双向与填空卡片以及图片和音频。富文本卡片在隔离的 WKWebView 中显示，使用 Web 的排版、公式、输入答案和可视化组件运行时。

「设置 → 自部署服务器」使用同步协议 v1 的 `GET /api/v1/head` 验证连接。填写 HTTPS 根地址和访问密钥。本机调试可用 HTTP 回环地址。客户端禁用重定向，验证成功后将地址、密钥和资料库版本一起保存到本机钥匙串。移除连接只清除本机配置。

从设置添加服务器时，验证后点「开启自动同步」，同步本机独立资料库。首次同步要求至少一端为空。温故账号使用独立数据库，登录后自动同步，退出后离线数据留在此设备上。可从「导入与导出」读写温故互动卡组（.wgpkg）和 Anki 卡组（.apkg），首次同步前建议导出含进度和媒体的备份。
