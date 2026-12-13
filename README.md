# 温故 Wengu

**把记忆这件事做到极致。**

温故是一个开源、本地优先、兼容 Anki 的下一代间隔重复学习工具，名字取自《论语》“温故而知新”。面向长期高强度专注复习而设计：极简克制的暖纸墨 / 雾面炭灰界面、零延迟离线 FSRS 排期、直接服务于主动回忆的可执行交互记忆卡（动态防死记变体、2D 过程/遮挡、3D 空间结构），以及一套前端同时支撑的桌面端、自部署 Web 与手机 PWA。完整产品定位与路线规划见 [docs/product.md](docs/product.md)。

## 定位与边界

- **温故负责「记住」与「抗遗忘」**：极速离线复习、FSRS 科学排期、可执行交互记忆卡、顽固错卡诊断与重构、跨端增量同步与可持续演进的活卡组生态，以及完整的数据掌控权。
- **「知新」与外部工具负责「深度理解」**：从教材、论文、代码出发的系统性导读与探索式对话，规划由独立产品「知新」或外部学习工具承载，不把温故做成臃肿的通用笔记库。
- **双轨 AI 衔接**：通过本机与远端 MCP 开放协议承接 Claude Code、Codex、Cursor 等外部 Agent；同时向普通学习者提供聚焦记忆本身的开箱即用 AI 工作流（BYOK 自带 Key 或可选托管额度），解决文档溯源制卡与顽固错卡重构。

## 原则

| 原则 | 含义 | 因此不做 |
|---|---|---|
| 长期专注优先 | 界面克制耐看，复习态外壳隐身、揭晓零位移、支持隐藏间隔预览 | 卡通厚按钮、高饱和游戏化糖果配色与视觉噪音 |
| 效果优先于时长 | 以真实记住率、记忆稳定性与单色热力图作为诚实反馈 | 脱离记忆效果的盲目刷时长、连胜火焰与虚假徽章 |
| 以证据为准 | 遵循认知科学：FSRS、主动回忆、双重编码与抗干扰 | 流行但缺乏记忆依据的做法 |
| 本地优先，跨端一致 | 浏览器内 SQLite WASM + OPFS 同时驱动桌面端、自部署 Web 与手机 PWA | 强制登录、依赖在线请求翻卡或把数据锁在云端 |
| 来去自由 | 导入 Anki `.apkg`，随时带进度导出；可执行视觉卡保留文本降级 | 私有格式与数据锁定 |
| 开源与可持续 | 客户端与自部署同步核心全部开源（AGPL-3.0），底层生态库宽松协议开放 | 把核心复习能力锁进闭源付费版 |

## 范围

- 兼容 Anki 卡组（`.apkg` 的导入和导出，含复习记录）。
- 不兼容 Anki 插件，不接入 AnkiWeb 同步，不复用 Anki 的代码。
- 不做通用双链笔记库或长篇交互式课程平台。

## 里程碑

| 里程碑 | 交付 | 完成标准 |
|---|---|---|
| **M0 底层引擎验证** | `.apkg` 导入导出对照、FSRS 排期对齐、5 万笔记低延迟本地库、隔离沙箱与生成自检原型 | 真实卡组往返无损，排期与 Anki 一致，翻卡延迟 < 100ms |
| **M1 极简专注体验与自用闭环** | 去除游戏风，重构暖纸墨/雾面炭灰界面、零位移复习画布、可隐藏间隔预览、按天复习历史与 28 周单色热力图、`HostAdapter` 抽离、三平台打包与自动更新 | 5 万笔记翻卡 P95 < 100ms，作者连续 14 天真实日常自用验收 |
| **M2 自部署 Web、增量同步与手机 PWA** | Go 单二进制 `wengu-server`（内嵌 `apps/web`）与 Docker 镜像、增量 OpLog 同步（可选 E2EE）、桌面连接自部署 Server、手机 PWA 离线复习、远端 HTTP MCP、英文界面与文档 | 桌面 + 自部署 Web + 手机 PWA 三端稳定同步，首批 20 名种子用户连续 14 天零丢数据 |
| **M3 可执行记忆卡与 AI 错卡重构** | 单画布零位移原地揭晓规范（动态防死记 + 2D 过程/遮挡 + 3D 空间卡）、内置开箱即用 AI 制卡审校与顽固错卡重构（BYOK/托管）、20 张跨学科对照实验、底层生态库宽松协议发包与全球首发 | 产出 10–20 张标杆交互卡，实验验证降低遗忘率；100 名外部用户连续 30 天跨端留存 |
| **M4 官方托管云与原生移动端** | 与自部署同源的官方加密云同步（Wengu Cloud）、免配置 AI 算力包、iOS / Android 原生应用 | 托管服务跑出首批稳定付费订阅，覆盖基础设施成本 |
| **M5 活卡组市场（Wengu Hub）** | Git 式活卡组增量更新与保留本地 FSRS 进度的无损合并、社区勘误协作、真实记住率背书与创作者分成市场 | 跑出 5–10 套头部付费活卡组，创作者获得稳定收益并支撑项目长期维护 |
| **M6 开放记忆基础设施与「知新」生态** | 面向阅读器、IDE、网课平台及独立产品「知新」的标准记忆汇入协议（Write to Wengu） | 外部工具与「知新」持续产出高质量可执行卡组并在温故中长期保持 |

## 架构要点

- **核心单位是知识点**：常规文字卡片与可执行交互视觉卡面挂载在同一知识点下，共享记忆进度与复习历史。
- **一套前端驱动三端形态**：`apps/web` 在后台 Worker 内直接运行 SQLite WASM（OPFS）与 FSRS 排期，通过 `HostAdapter` 同时适配 Electron 桌面端、Go 单二进制自部署 Web（`wengu-server`）与手机 PWA；同步层采用只追加批次日志、笔记字段级合并与 SHA-256 媒体去重。端到端加密仍在规划中。
- **单画布零位移原地揭晓**：视觉卡面作为独立 ES Module 运行在无网络、无存储权限的隔离 `iframe` 中，宿主注入图形库与主题变量；翻面时问题区零位移，在同一画布原地平滑揭晓答案，完整保留纯键盘 `Space` + `1–4` 的极速复习节奏。

## 技术选型

- TypeScript、React、Vite，3D 用 three.js（WebGL2），2D 用 SVG / Canvas。
- 一套 Web 前端（`apps/web`）同时封装为 Electron 桌面端、Go 单二进制自部署 Web 与移动端 PWA / 原生壳。
- 本地存储用 SQLite（浏览器中用 WebAssembly + OPFS，配合合并回滚日志 VFS 保持低延迟）。
- 排期用 FSRS 官方的开源 TypeScript 实现。
- 本机代理与自部署同步服务均使用 Go 构建独立轻量二进制。

## 代码结构

- `docs/product.md`：产品定位、核心边界、可执行记忆卡规范、活卡组市场与 M0–M6 里程碑规划。
- `packages/core`：数据模型和排期，不依赖界面。
- `packages/anki`：`.apkg` 的导入和导出。
- `packages/runtime`：沙箱宿主和组件接口。
- `packages/generator`：M0 阶段自动生成、自检与修复的技术验证原型（其中的静态检查、沙箱验证与库注入能力将复用到 M3 校验链路）。
- `apps/web`：核心 Web 应用（桌面端、自部署 Web 与手机 PWA 共用）。
- `apps/server`：[自部署服务和部署指南](apps/server/README.md)。
- `apps/desktop`：Electron 桌面端、打包配置、`wengu-mcp` 与桌面集成测试。
- `apps/android`：Jetpack Compose 原生应用，云端构建与验收见 [Android 说明](apps/android/README.md)。
- `apps/ios`：SwiftUI 原生 iPhone 和 iPad 应用，运行步骤见 [iOS 说明](apps/ios/README.md)。
- `apps/prototype/quiet`：极简专注风静态可交互原型（暖纸墨浅色 + 雾面炭灰深色 + 零位移复习画布）。
- `apps/prototype/magazine`：前期探索的杂志风界面原型（数据写死），部署在 https://magazine.wengu.dev。
- `apps/prototype/game`：前期探索的游戏风界面原型，部署在 https://game.wengu.dev。

## 当前开发状态

桌面端、Web 和手机 PWA 的制卡与编辑页支持直接录音、上传音频、试听和移除。录音保存为 WAV，沿用 Anki 的 `[sound:文件名]` 格式，随卡组同步后可以离线播放。移除卡片上的音频只会移除引用，其他卡片仍可使用同一文件。

iOS、iPadOS 与 Android 通过 [移动端入口](packages/core/src/mobile/collection.ts) 调用 Web 的 TypeScript 引擎。制卡与编辑、卡组、检索、暂停、复习队列、FSRS 评分与撤销、统计及服务器资料库版本校验在 TypeScript 中实现。SwiftUI 和 Compose 保留原生界面，JavaScriptCore 和 QuickJS 离线执行同一份脚本，SQLite 保存在设备上。

移动端首次运行使用空库。共享引擎支持多字段笔记、双向卡、填空卡、标签、筛选、媒体、Anki 导入导出与增量同步。原生应用使用系统文件选择器和凭据存储，富文本卡片使用 Web 的隔离渲染器。账号资料库与本机独立资料库分开保存。首次自部署同步要求至少一端为空，双方都有内容时先导出备份并在同一端导入。
网页版和手机 PWA 复习时，点题目或普通卡片内的空白处就能显示答案。互动卡可点题目翻面，图形区仍可拖动和点选。翻面后需单独评分。


M0 的导入导出、排期、沙箱和生成原型已完成。真实热门卡组（Ultimate Geography、MCAT、日语核心词汇等）的导入、渲染和导出往返已用 Anki 官方库逐项对照，结果一致；对照脚本是 `corepack pnpm --filter @wengu/anki verify:real <卡组路径>`。
M1 的导入、手动制卡、复习、浏览编辑、统计、导出、本地持久化、三平台打包、macOS Developer ID 签名公证、应用内更新与本机 Agent（`wengu-mcp`）基础读写均已实现；5 万笔记卡组上评分到显示下一张卡的延迟 P95 约 60 毫秒，达到 100 毫秒以内的目标。
[温故官网](https://wengu.dev/)已开放[免费注册](https://app.wengu.dev/#/register)。官方 Web 与手机 PWA 使用邮箱和密码登录，卡组、附件与复习进度自动同步。官方版和自部署版都支持 SSE 实时通知，前台设备收到通知后拉取增量，断线后会自动重连。每个账号有 100 MB 附件空间，卡片文字和复习记录不占用这部分额度。两个版本都使用 SQLite 保存同步历史，支持[在线备份与恢复](apps/server/README.md#在线备份与恢复)。官方版附件存入私有 COS，自部署版默认存到本地磁盘。使用说明、限制和部署见[官方服务](apps/official/README.md)。

自部署 Web 和手机 PWA 首次打开时可在欢迎页顶部输入访问密钥，直接同步已有卡组。也可从欢迎页或制卡页新建卡组。制卡途中创建卡组会自动选中它，并保留草稿。
英文界面默认使用随应用打包的 [Allo Friendly](https://github.com/joshpuckett/allo)（[OFL 1.1](apps/web/public/fonts/allo/OFL.txt)）。切换界面语言不会改变卡片正文的字体。
桌面端详情与运行命令见 [apps/desktop/README.md](apps/desktop/README.md)；Linux AppImage 和 Apple 芯片版已验证启动，Intel 版和 Windows 版尚未在真机运行。
当前已将 `apps/web` 彻底去除前期游戏风视觉外皮，完成极简专注界面的重构（暖纸墨浅色 + 雾面炭灰深色、单屏首页与真实按天复习历史的 28 周单色热力图、Zero-Chrome 零位移复习画布、可隐藏间隔预览与克制印章标识）；作者本人连续 14 天真实日常自用验收仍待完成。桌面端可在「连接 Agent」复制一条通用指令，通过 [官网连接指南](https://wengu.dev/llms.txt) 发现并验证本机连接。

M2 已开始。Go 单文件服务内嵌 Web，桌面端、Web 与手机 PWA 可同步卡组、笔记、媒体和复习进度。已用 Electron、Chromium 和移动视口 WebKit 验证停服离线复习与恢复同步。首次部署见[自部署指南](apps/server/README.md)，合并与冲突规则见[同步协议](docs/sync.md)。真机长期使用和 20 人连续 14 天验收待完成，端到端加密、远程 MCP 和英文文档后续推进。

在仓库根目录运行：

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm --filter @wengu/web dev
corepack pnpm --filter @wengu/desktop dist:linux
```

## 协议与贡献

- 本项目源代码采用 [GNU AGPL-3.0](LICENSE) 开源协议。
- 欢迎参与贡献，提交 PR 前请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)（含贡献者许可协议说明）。
- 开源协议仅适用于源代码；“温故”、“Wengu”名称及应用图标归项目作者所有，二次分发请使用独立名称与图标。
