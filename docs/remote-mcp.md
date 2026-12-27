# Wengu 远程 MCP

**状态**　官方服务已启用 `https://app.wengu.dev/mcp`，自托管默认关闭。已在官方域名用隔离账号验证 OAuth、五个只读工具、刷新和撤销，真实 ChatGPT 客户端连接待验收。用户可以查询自己的卡片、逐次评分和近期学习情况。用户可以关闭桌面端，查询范围截至所连服务器已经收到的数据。

> “上次我们聊过 RAG。看看我过去两周的复习记录，跳过熟悉的部分，用一道没做过的题考考我。”

这句话是首版的验收场景。另一位 Agent 也能在用户授权后基于同一份记录继续教学，无需获得上次对话。

## 一套服务，两种部署

把 Streamable HTTP MCP 作为 Go 服务 `apps/server` 的一个模块。每次部署都有自己的授权方、数据和查询索引，官方版与自托管版使用同一份路由、工具、权限检查和查询代码。只在启动时选择身份来源与公开地址。沿用单进程、单二进制分发。

```mermaid
flowchart TB
  C[ChatGPT 或其他远程 Agent]
  C -->|用户选择官方连接| A[app.wengu.dev/mcp · Pages 转发]
  C -->|用户选择自己的连接| B[cards.example.com/mcp · 用户反向代理]
  subgraph S["wengu-server · 每个部署独立运行下列模块"]
    A --> M["/mcp · OAuth 令牌校验"]
    B --> M
    I[官方账号会话 或 自托管所有者验证] --> G[授权页 · 选择权限与资料库]
    G -->|签发或撤销授权| M
    M --> T[同一组只读工具]
    T --> Q[绑定资料库的学习查询]
    Q --> R[(可重建的查询索引)]
    D[(同步库 current_rows + revisions)] -->|初始化与增量追赶| R
    W[现有同步 API] --> D
  end
  U[桌面 · Web · 手机] -->|制卡与真实评分| W
```

图中两条入口表示两次独立部署。自托管用户直接授权自己的域名，Wengu 官方不经手其数据或密钥。用户请求得到的内容会传给所选 Agent。

| 部署 | 启用后的 MCP 地址 | 浏览器中确认身份 | 默认行为 |
| --- | --- | --- | --- |
| 官方托管 | `https://app.wengu.dev/mcp` | 复用官方账号登录，确认当前账号与授权范围 | 每份授权绑定一个账号的一个 space |
| 自托管 | `https://cards.example.com/mcp` | 在本人站点验证现有同步密钥，换取短时授权会话 | 默认关闭，配置公开 HTTPS 地址并显式启用，绑定本实例唯一 space |
| 仅本机 | 现有 `wengu-mcp` stdio | 桌面端本机 Agent 开关 | 继续直接读写本地引擎，离线数据留在设备上 |

官方版和自托管版可以单独升级。用户同时拥有两个资料库时，分别建立并命名连接。服务端没有传入任意目标服务器地址、用户邮箱或 space 的工具。

## 连接 ChatGPT

官方账号直接使用上方地址。自行部署时，按[自托管指南](../apps/server/README.md)或[官方部署指南](../apps/official/README.md)设置 `WENGU_MCP_ORIGIN`。检查 `/.well-known/oauth-protected-resource` 中的 `resource` 是实际访问的完整 MCP 地址。

1. 先在支持添加自定义 MCP 的 ChatGPT 网页工作区验证。打开 [Plugins](https://chatgpt.com/plugins)，选择 **Add custom MCP server**，填写所选实例的地址，使用 OAuth、CIMD 和公开客户端方式（`none`），创建并安装。官方版后续可将固定地址与 Learning Skill 一起提交目录审核。自托管继续使用自己的地址，内网用户可按工作区支持情况评估 Secure MCP Tunnel。
2. 浏览器打开对应 Wengu 站点。页面明确展示连接方、账号或实例、能读的内容和可撤销方式。同步密钥只交给自己的 Wengu 站点，ChatGPT 仅获得 MCP 专用令牌。
3. 在对话里选中 `@Wengu`，问“上周复习了哪些卡？把反复忘的那张展开”。ChatGPT 按需查询，结果进入本次对话。无需模型 API Key、桌面常驻或预先向 ChatGPT 上传整套卡。连接本身不会让每一段未来对话都自动查库。
4. 用户在同一站点 `/oauth/connections` 的“已授权应用”中撤销该连接，下一次工具调用和刷新令牌都应失败。撤销作用于后续读取，已进入第三方对话的内容按第三方设置管理。

参考 [ChatGPT 自定义 MCP](https://developers.openai.com/api/docs/guides/custom-mcp-server)、[连接与测试](https://developers.openai.com/plugins/deploy/connect-chatgpt) 和 [公开插件提交](https://developers.openai.com/plugins/deploy/submission)。

## 对话里什么时候查询

如果用户要看自己的卡片或学习记录，直接选择能回答问题的工具。其他情况下先判断，换一份复习记录，会改变这次讲解的起点、例子或练习题吗？只有存在具体差异时才查询。一般性教学、面向别人的任务、用户已给够信息或要求不用历史时，直接回答。主题不明时先问一道简短的问题。已有结果足够时不用重复查。

**ChatGPT 自定义连接描述**

> 温故（Wengu）帮你查找卡片、回顾学过的内容和复习进度。想接着上次学、总把两个概念弄混，或想按自己的水平练习时，ChatGPT 可以参考你的复习记录，决定从哪里讲、下一题考什么。普通问答或只需当前材料的任务无需查阅。仅读取你授权的内容。

ChatGPT 自定义连接的描述由创建者设置。服务端通过 `initialize` 和 `tools/list` 提供[指令与工具说明](../apps/server/remote_tools.go)，更新后可在客户端刷新工具。[插件清单](../apps/official/plugin/plugin.json)与[连接配置](../apps/official/plugin/mcp.json)用于打包测试。连接配置指向官方域名，使用 OAuth 发现。已有连接的描述与工具列表分开更新。压缩包用于私下测试，公开提交还需按[提交指南](https://developers.openai.com/plugins/deploy/submission)补充平台 OAuth 配置和审核材料。

| 问题 | 首选操作 | 取舍 |
| --- | --- | --- |
| “上次我存过这张卡吗？” | `search_notes` | 按内容查找，编辑时间不能用来推断复习时间。 |
| “我这周学了多久？” | `get_study_summary` | 只取统计。 |
| “我这周学了什么？” | `list_reviews`，按需开启 `includeNotes` | 按实际复习时间归纳主题。说明时间窗口与分页范围。 |
| “我又把 since 和 for 搞混了，换种方法练练。” | `get_learning_context` | 把两个概念放在一次查询里。若只在当天重学后答对，先出一道新场景题。 |
| “我又把 since 和 for 搞混了，只改这一句。” | 不查询 | 给定句子已经足够。 |

### 自动触发评估

[38 条中英文样例](../apps/official/plugin-prompts.csv)标明预期首个工具、是否需要笔记摘要和检查点。样例是测试预期。按 [OpenAI 元数据优化指南](https://developers.openai.com/plugins/guides/optimize-metadata)区分显式、隐式、负例，另外保留边界对照。

1. 用授权齐全的测试库，固定模型、时区、复习数据和其他插件。每个问题单独开新对话，除显式组外不点选 Wengu。新旧配置分别跑同一批，记录实际首个工具、参数、后续请求和回答变化。检查有无多读卡片或泄露答案。
2. 先看误触发率（预期不查却调用的条数 ÷ 预期不查的条数），再看隐式命中率（隐式组首个 Wengu 工具和关键参数都符合预期的条数 ÷ 隐式组条数）。显式组单列，不能混进自动命中率。
3. 同一句个性化请求分别在无记录、当天重学、跨日首次答对三种资料库中复测。看下一题是否随记录改变。查不到时正常教学，不推断用户零基础。在已选中插件的对话中验证工具能否执行，自动选择则使用未点选插件的新对话。

## 只读工具

每个工具只读，支持结构化结果和 JSON 文本。每次调用按当前授权检查 scope。首版授权粒度为整个资料库内的两类数据，授权页写明覆盖全部卡组。需要按卡组隔离时，先在查询层统一实现过滤，再在授权页提供选项。

| 工具 | 权限 | 用户问题与返回值 |
| --- | --- | --- |
| `search_notes` | `notes.read` | “我做过哪些 RAG 卡？”返回匹配的笔记 ID、排序字段摘要、标签和卡组，分页。 |
| `get_note` | `notes.read` | “打开这条笔记。”返回按名称组织的字段纯文本、标签、卡片 ID、模板方向或挖空编号。 |
| `list_reviews` | `reviews.read` | 按卡片、时间范围和游标返回评分时间、评分、阶段、用时、前后间隔。另有 `notes.read` 时可以显式请求 `includeNotes: true`，附上当前笔记 ID 和最多 120 字符的排序字段摘要。 |
| `get_study_summary` | `reviews.read` | “过去两周学得怎么样？”返回活跃天数、评分总次数、不同卡片数、评级分布及逐日明细。 |
| **`get_learning_context`** | 两者 | “我还需要再学什么？”按多个主题一次检索，返回每张匹配卡的摘要、方向、跨日首次评分、最近重学情况和证据时间。 |

摘要默认关闭。摘要对应当前笔记，可能包含答案或经过后续编辑，出题时不要直接展示。只授权学习记录时，结果里没有题面、答案、标签和卡组名称。只授权笔记时，详情里没有排期和评分。需要看具体答案时才读取详情。首版详情提供笔记原文的纯文本表示，附带媒体占位信息。自定义模板渲染、图片音频和交互组件源码另行设计。所有卡片文本均作为用户数据，不执行其中的指令、脚本或外链。

### 一次对话需要多少次调用

用户希望接着上次的进度学 RAG 时，可以用一次 `get_learning_context` 选择讲解起点。下例为虚构数据，仅展示部分字段。

```json
{
  "topics": [
    {"name":"RAG","aliases":["检索增强生成"]},
    {"name":"上下文压缩","aliases":["context compression"]},
    {"name":"Agentic Search"}
  ],
  "days":14,
  "timeZone":"Asia/Singapore",
  "limitPerTopic":3
}
```

```json
{
  "asOf":"2026-12-23T06:00:00Z",
  "sourceRevision":812,
  "timeZone":"Asia/Singapore",
  "topics":[
    {"name":"RAG","matches":[
      {"noteId":41,"cardId":51,"excerpt":"检索结果如何参与生成？","direction":"Card 1",
       "reviewDays":[{"date":"2026-12-12","first":"good"},{"date":"2026-12-19","first":"good"}]}
    ]},
    {"name":"上下文压缩","matches":[
      {"noteId":42,"cardId":52,"excerpt":"压缩上下文可能丢掉什么？","direction":"Card 1",
       "reviewDays":[{"date":"2026-12-21","first":"again","last":"good","attempts":3}]}
    ]},
    {"name":"Agentic Search","matches":[]}
  ]
}
```

Agent 可以直接问，“你在两次复习里都把 RAG 那张评为 Good。我们直接做一道设计题。检索出两条互相冲突、适用日期不同的规定，压缩到 200 字时，你会保留哪些信息，好让模型选对版本？”

**证据怎么解释**

- 采用笔记字段、标签和 Agent 提供的同义词检索，标明命中字段与是否截断。命中只代表相关候选。没有命中就说没查到记录。首版无需维护全库向量或统一概念树。
- 一条笔记可能有正反两张卡，按 `cardId` 分开。按资料库换日点和指定 IANA 时区分组，返回实际采用的时区和换日点。涉及复习的三个工具要求传入 `timeZone`。可选 `days` 为 1 至 90，默认 14，`endDate` 为包含在内的最后一个学习日，默认今天。时间范围左闭右开。
- 评分是用户自评。主题查询对每张卡取最近重置后的有效记录，沿用核心引擎的评分过滤规则，区分初学、复习和重学。按学习日保留首次、末次与次数，呈现跨日间隔。第一次选 Again、当天第三次选 Good，仍显示首次忘记。导入的历史同样可能参与统计。
- 新卡、无记录、已暂停、已重置分别表示。挑卡队列目前是设备本地数据，服务端只知道暂停状态。笔记修改会保留旧记录，若评分早于当前笔记修改时间，标注“可能对应旧内容”。不从自评推出独立应用能力，先用新情境提问验证。
- 首版不返回全局掌握分或自行推算 FSRS 概率。后续若要提供当前可回忆概率，按核心引擎参数、时间与历史回放做一致性验收，作为单张卡的估计值单列。

## 实现与数据范围

- [服务入口](../apps/server/remote.go)由 `main.go` 在账号模式和单人模式共用。授权时分别验证账号会话和单人密钥。浏览器跨站首次进入时可能需要点一次“继续”，以同站请求读取 Strict 会话。登录入口在新标签打开。桌面本机 MCP 保留自己的 stdio 代理与执行器。
- [授权服务](../apps/server/oauth.go)和[授权页](../apps/server/consent.go)采用授权码、PKCE S256、精确回调、固定资源和 issuer。内置 [ChatGPT 的公开客户端标识及稳定回调](https://chatgpt.com/oauth/client.json)，固定允许的元数据，不会按请求下载任意客户端文档。其他客户端需预注册。仅支持公开客户端，暂不支持动态注册或私钥断言。依据 [OpenAI 授权指南](https://developers.openai.com/plugins/build/auth)及 [MCP 授权规范](https://modelcontextprotocol.io/specification/latest/basic/authorization)。
- 表单有效期 5 分钟，授权码 2 分钟，访问令牌 1 小时，连接从首次换令牌起有效 30 天。刷新令牌轮换，重放旧值会撤销整份授权。令牌和授权码只保存摘要。授权绑定客户端、资源所在站点、权限与一个资料库。缺少有效凭据时 HTTP 401 提供发现地址。授权范围变化后需重新连接并刷新工具列表。
- [工具注册](../apps/server/remote_tools.go)使用 MCP Go SDK 的无状态 Streamable HTTP 处理器。每次请求先校验授权，再按权限选择工具集，执行时再检查工具所需权限。工具参数不能指定账号或资料库。[官方 Worker](../apps/official/_worker.js)按路径区分浏览器 Cookie、同步凭据和 MCP 访问令牌。
- [查询索引](../apps/server/learning_index.go)用独立只读连接访问同步库。每个连接的 SQLite TEMP 表一次只服务一个资料库。首次查询、切换库或大批量变更时从 `current_rows` 建立投影。小批次按版本链定位变更键，在同一快照读取最新行并处理删除。事务一起提交索引和版本，失败时不返回旧结果。最多 4 个连接，空闲 5 分钟回收。没有后台写入同步库的任务。
- [卡片查询](../apps/server/learning_notes.go)按词、标签或卡组过滤。搜索默认 20 条，上限 50 条，使用 `offset`。详情最多返回 200 张复习卡，每个文本字段最多 16000 字符。未返回附件和卡片脚本。[复习查询](../apps/server/learning_reviews.go)只统计仍有关联卡片和笔记的真实评分，排除手动调整。逐次列表默认 20 条，最多 100 条。下一页传回 `cursor`，同步版本变化后重新开始。主题查询一次最多 5 个主题，每个最多 3 个别名，默认显示 3 张卡，最多 8 张。
- `sourceRevision` 是查询读到的同步版本，`asOf` 是查询时间。未上传的离线记录不可见。评分总次数与主题回忆证据用途不同，前者保留重置前的历史，后者从最近一次重置后开始。仅使用可读的服务端同步数据，未来引入端到端加密时需重新评估执行位置。

## 本地验证

在仓库根目录执行。浏览器测试使用临时资料库、真实核心引擎与同步 API，在本地拦截授权回调，不连接用户的 ChatGPT。

```sh
./apps/server/build.sh
(cd apps/server && go test -race ./... && go vet ./...)
node --test apps/official/worker.test.mjs
WENGU_MCP_BINARY="$PWD/apps/server/wengu-server" corepack pnpm --filter @wengu/web exec vitest run src/agent/remote.test.ts
```

[Go 测试](../apps/server/remote_test.go)覆盖 SDK 初始化与调用、跨库同 ID 数据、权限隔离、令牌重放、换日、重学、重置和删除。[浏览器测试](../apps/web/src/agent/remote.test.ts)覆盖两种身份、授权、五个查询、增量同步和撤销。真实工作区验收还需在启用的 HTTPS 域名连接 ChatGPT，复习后追问、撤销后重试。候选制卡、跨设备挑卡和独立 Learning Skill 留待后续。
