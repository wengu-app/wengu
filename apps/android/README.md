# 温故 Android

独立的 Kotlin + Jetpack Compose 工程，支持 Android 8.0（API 26）及以上。使用 JDK 17、Gradle 8.13、Android SDK 36。

推送 Android 代码到 `android/native` 后，在 GitHub Actions 的 Android 任务里下载 Wengu-Android，解压得到调试 APK。工作流使用临时调试签名，跨次构建可能无法覆盖安装。若要保留本机数据，请勿卸载或清除应用存储。

本地构建需要 Node 24，在仓库根目录执行 `corepack pnpm install --frozen-lockfile`，再在本目录执行 `gradle :app:assembleDebug :app:testDebugUnitTest`。

- 首次启动可以登录温故账号、仅在本机使用，或直接连接自部署服务器并同步。空库可以直接制卡和导入 Anki。账号为空时可以确认复制本机资料。
- 制卡、队列、FSRS 评分、撤销和统计均由 `packages/core/src/mobile` 调用 Web 引擎处理。Gradle 构建时打包脚本，应用内 QuickJS 离线执行，AndroidX SQLite 保存数据。
- 在卡片页按问题、答案或笔记检索。点按卡片可编辑或换组，点右侧按钮暂停或恢复。
- 设置中可更换外观、隐藏评分间隔。自部署服务器连接只支持 HTTPS 根地址，验证后使用 Android Keystore 密钥加密保存连接，从设置添加连接时需手动开启同步。
- 支持双向卡、填空、标签、图片与音频，富文本卡片使用 Web 的隔离渲染器。可导入、导出温故互动卡组（.wgpkg）和 Anki 文件（.apkg）。温故账号与本机资料库分开保存，退出登录会保留离线资料。首次同步前请导出备份。

## 云端验收

构建成功后，工作流在全新 Android 14 模拟器上运行引擎集成测试和 Compose 界面测试。下载 Wengu-acceptance 查看 PNG 截图和九段 MP4 录屏。

- `rich` 创建一条双向笔记，检查隔离渲染器显示题目、答案和反向卡片。
- `artifact` 导入温故互动卡组，检查沙箱渲染、原地翻面、评分和撤销。
- `tools` 温故账号、导入导出、筛选和排期依据。
- `review` 全库复习、显示答案、评分、撤销和再评分。
- `deck` 完成艺术史三张卡，核对剩余数量。
- `create` 新建卡组、添加并学习一张带补充说明的卡片。
- `manage` 搜索、编辑笔记、暂停与恢复、按新笔记搜索。
- `appearance` 炭灰外观、隐藏间隔、查看服务器设置、复习和统计。
- `first` 选择本机使用、空库首次制卡、复习、完成和撤销。

各场景使用独立资料库。测试通过 Compose 输入整段文字；录屏从首页加载完成开始，结束于退出测试 Activity 之前。
