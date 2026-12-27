# 温故 Wengu · 可视化卡片数据、存储与同步架构设计（正式定稿 v2.0）

> **状态**：已定稿（经 Codex `gpt-6.3-astra` / Kiro `claude-opus-5.5` / Antigravity `gemini-4-carbon` 三方审核，并经产品决策人全部拍板）
> **兼容性边界**：**彻底废弃旧版可视化实现**（旧 `presentations` 表、旧 `mount(root, ctx)` 组件模型、旧 `set_visual_card` MCP 工具），不保留旧可视化兼容层。完整保留现有普通卡片体系（Anki `.apkg` 兼容、`knowledge_points`、`review_items`、`revlog`、FSRS 排期、5 万笔记 P95 < 100 ms 性能基线）。

---

## 1. 产品定位与六项最终拍板决策

温故的使命是帮助用户把知识真正写入长期记忆。可视化卡片的定位是：**「极速记忆底座（文字 + FSRS）+ 对齐 Claude Artifact 的高自由度离线展示与同步容器」**。

1. **创作形态（Artifact 单文件 HTML）**：不限制用户与 AI 的表达天花板——单文件 HTML（自由编写 HTML / CSS / SVG / Canvas / WebGL / Three.js / D3 / KaTeX / 交互小游戏），同时原生支持纯代码 3D 与标准 `.glb` 3D 模型文件。
2. **绑定粒度（决策 1A）**：新建可视化卡坚持**组织方式 1（一卡一知识点）**，每张卡自带独立的文字版正反面；底层绑定表 `visual_links` 以 `(kp_id, ord)`（主键 `slot = "${kp_id}:${ord}"`）定位，既保持新建单卡极简（恒为 `ord = 0`），又能精准给导入的 Anki 双向卡 / 多空 Cloze 卡的某张特定卡片挂载可视化而不剧透。
3. **复用与升级模型（决策 2A）**：在不可变视觉包 `visual_bundles` 之上增加轻量可变**作品层 `visual_works`**（含可读标题与 `head_bundle_id`）。50 张卡共用 1 套小游戏或 1 个 15 MB 3D 模型时，修改作品代码只需同步 **1 行 `visual_works`** 即可让全部卡片升级，同时也支持单卡“分叉”为独立作品。
4. **零阻塞两级同步与存活引用配额（决策 3A）**：SQLite 元数据零阻塞秒入库（立刻开刷文字版）；入口 HTML 走后台批量拉取接口（`POST /api/v1/blobs/batch`，绕开 `60 req/s` 限流），静态预览图与 > 512 KiB 重资产按「固定离线卡组 → 今日到期队列 → 按需点击」后台水合；云端配额由服务端下发并仅按**当前存活引用**计费，脱离存活引用的历史废弃大文件经缓冲期后自动 GC 释放空间。
5. **小游戏自动评分与焦点安全（决策 4B）**：小游戏/互动题允许通过 `window.wengu.reportInteraction` 直接触发 FSRS 自动评分（`correct → Good`，`incorrect → Again`），同时必须**保留一键撤销与手动改判**，且预览/验证态严禁触发真实评分；宿主始终掌控焦点生命周期（翻面或结束强制收回焦点，且快捷键转发严格校验 `event.isTrusted`）。
6. **导入运行策略、防连刷与预览图（决策 5B + 6A）**：导入 `.wgpkg` 的可视化卡默认直接运行并在导入页展示清晰安全提示（全靠沙箱隔离与 Electron 进程级断网防护）；`group_key` 默认 `NULL`（不误埋共用小游戏的 50 张卡），仅显式指定同 `group_key` 时在队列内错开出题；静态预览图 Poster 定为**可选渐进增强**（允许 `NULL`，不阻塞保存与同步）。

---

## 2. 可视化容器契约（Wengu Artifact Runtime v2）

### 2.1 文档组装与隔离沙箱（严禁 `srcdoc` 继承父 CSP）

- **独立沙箱 URL 交付**：保留独立沙箱文档地址（`visual-frame.html` 与离线 `offline-visual-frame.html`），避免 `iframe.srcdoc` 继承宿主 `script-src 'self'` CSP 导致内联脚本被拦截。
- **Electron 看门狗全覆盖**：`apps/desktop/src/main.ts` 的 `watchCardFrames` 必须同时匹配 `visual-frame.html` 与 `offline-visual-frame.html`（修复生产 SW 激活后看门狗失效的问题）。
- **一次性组装与事件补发**：宿主通过 `MessageChannel` 将已声明资产的 `File`/`ArrayBuffer` 与内置库包传入沙箱；沙箱内铸造 `blob:` URL 后，按固定顺序组装完整文档——
  1. `<meta http-equiv="Content-Security-Policy" content="...">`（禁止一切外网请求、表单、导航、弹窗、存储）；
  2. 内联 `window.wengu` 桥接脚本、初始状态与主题 CSS 变量（`--wg-bg`、`--wg-surface`、`--wg-text`、`--wg-muted`、`--wg-border`、`--wg-accent`、`--wg-success`、`--wg-danger`、`--wg-warning`）；
  3. `<script type="importmap">`（合并/替换用户自写 importmap，严格位于首个 `<script type="module">` 之前）；
  4. 用户单文件 HTML 主体；
  并在装载完毕后确保 `DOMContentLoaded` / `load` 监听器正常触发。
- **舞台高度契约**：默认提供稳定舞台容器（桌面默认高度 `520px`，或读取 `capabilities.preferredHeight`，卡片可调用 `window.wengu.setHeight(h)` 调整；移动端适配可用视口高度），彻底杜绝 `height: 100%` / `100vh` 在 `ResizeObserver` 下的塌缩或无限增高循环。
- **GPU 与音频卫生**：切卡/销毁时释放 `blob:` URL 并调用 `WEBGL_lose_context`（防止触发浏览器 16 个 WebGL Context 上限）；离屏验证模式自动静音，防止后台校验时小游戏音频突然外放。

### 2.2 宿主注入桥：`window.wengu`

```ts
export type ArtifactPhase = "question" | "reveal";
export type ArtifactTheme = "light" | "dark";
export type ArtifactContextMode = "review" | "preview" | "verify";

export interface WenguArtifactBridge {
  readonly apiVersion: 2;
  readonly context: ArtifactContextMode;
  readonly phase: ArtifactPhase;
  readonly theme: ArtifactTheme;
  /** 本卡专属参数 JSON */
  readonly props: Readonly<Record<string, unknown>>;
  /** 当前 (kp_id, ord) 脱敏渲染后的文字正反面与标签（提问态自动隐去挖空答案） */
  readonly note: Readonly<{ front: string; back: string; tags: string[]; ord: number }>;
  /** 本次复习会话固定种子（翻面、切主题、重载保持一致） */
  readonly seed: string;

  /** 基于 seed 的确定性随机数 [0, 1)，避免 AI 用 Math.random() 导致翻面跳题 */
  random(): number;

  /** 订阅原地翻面与主题切换 */
  onPhaseChange(cb: (phase: ArtifactPhase) => void): () => void;
  onThemeChange(cb: (theme: ArtifactTheme) => void): () => void;

  /** 获取视觉包声明的外部资产（支持 .glb / PNG / WebP / SVG / Audio / JSON） */
  hasAsset(name: string): boolean;
  /** 返回沙箱内已就绪的 blob: URL（同步返回；未就绪或未声明时返回 null） */
  assetUrl(name: string): string | null;
  /** 按需异步获取二进制字节（适合大型模型懒加载） */
  assetBytes(name: string): Promise<ArrayBuffer>;

  /** 可选：动态声明期望舞台高度（像素，受宿主安全区间约束） */
  setHeight(heightPx: number): void;

  /** 主动请求翻面（提问态 → 揭晓态） */
  requestReveal(): void;

  /**
   * 上报交互结果。
   * - outcome: 'correct' | 'incorrect' | 'completed'
   * - score: 可选 [0, 1] 得分（入库转千分比整数 score_bps）
   * - autoRate: 若为 true 且处于 review 上下文，允许按 outcome 自动触发 FSRS 评分
   *   （correct → Good(3)，incorrect → Again(1)），宿主展示明显提示并允许一键撤销/改判。
   */
  reportInteraction(result: {
    outcome: "correct" | "incorrect" | "completed";
    score?: number;
    detail?: string;
    response?: unknown;
    autoRate?: boolean;
  }): void;
}
```

### 2.3 离线内置图形库目录（真实打包 + 精确版本锁定）

宿主提供离线内置库目录（支持裸名别名映射至当前内置精确版本，如 `"three"` → `three@0.187.0`），并在构建阶段完整打包以下库，通过沙箱内 `blob:` + `importmap` 离线注入：

- **`three`**（`three` + `three/addons/controls/OrbitControls.js` + `three/addons/loaders/GLTFLoader.js`）
- **`d3`**（`d3` 完整 ESM 包）
- **`katex`**（`katex` ESM + 内联字体后的离线 CSS，保证 `Origin: null` 沙箱下数学公式字形完整渲染）

### 2.4 快捷键与键盘焦点安全

- 帧内快捷键转发**强制校验 `event.isTrusted === true`**，杜绝恶意脚本伪造 `KeyboardEvent` 替用户刷分。
- 声明了 `capabilities.capturesKeys`（如方向键/WASD/Space）的小游戏卡：默认由宿主提供清晰的「进入交互 / 退出交互」焦点控制；在翻面（`reveal`）或 `reportInteraction` 完成后，宿主自动收回键盘焦点，保证 `Space` / `1-4` / `Z`（撤销）永远可用。

---

## 3. 核心数据形态与 SQLite Schema

### 3.1 四块核心结构（彻底替代旧 `presentations` 表）

保留现有核心表：`collection`、`note_types`、`deck_presets`、`decks`、`tags`、`knowledge_points`、`knowledge_point_tags`、`knowledge_points_fts`、`review_items`、`revlog`、`media`。

新增 Schema Migration（删除旧 `presentations` 表并清理 `sync_dirty` 中残留的 `presentations` 记录）：

```sql
-- 1. 不可变视觉包（同步表；内容寻址，同 id 严禁覆盖不同内容）
-- id = SHA-256(canonical_json({ format_version, entry_hash, libraries, assets, capabilities }))
CREATE TABLE visual_bundles (
  id             TEXT PRIMARY KEY,
  format_version INTEGER NOT NULL DEFAULT 1,
  entry_hash     TEXT NOT NULL,              -- 入口单文件 HTML 的 SHA-256
  entry_bytes    INTEGER NOT NULL,           -- 入口 HTML 字节数（上限 512 KiB）
  libraries      TEXT NOT NULL DEFAULT '[]', -- JSON 数组，如 ["three@0.187.0", "katex@0.16"]
  assets         TEXT NOT NULL DEFAULT '{}', -- JSON: { "heart.glb": { "hash": "...", "size": 12345, "mime": "model/gltf-binary" } }
  capabilities   TEXT NOT NULL DEFAULT '{}', -- JSON: { "capturesKeys": [...], "preferredHeight": 520, "autoRate": false }
  created_at     INTEGER NOT NULL            -- unix ms（仅信息字段，不参与 id 哈希计算）
) WITHOUT ROWID;

-- 2. 可变作品表（同步表；供多卡复用并一键升级）
CREATE TABLE visual_works (
  id             TEXT PRIMARY KEY,           -- UUID v4
  title          TEXT NOT NULL,              -- 人类与 AI 可读的作品名（如 "3D 心脏解剖场景"）
  head_bundle_id TEXT NOT NULL,              -- 当前最新版本 visual_bundles.id
  props_hint     TEXT NOT NULL DEFAULT '{}', -- 可选：props 示例/结构说明 JSON，便于 AI 续制同系列卡
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX visual_works_head ON visual_works (head_bundle_id);

-- 3. 卡片与视觉作品绑定（同步表；主键 slot = "${kp_id}:${ord}"）
-- 新建可视化卡统一为独立 Basic 单卡知识点（ord = 0）；存量多卡 Anki 笔记可精准绑到指定 ord
CREATE TABLE visual_links (
  slot               TEXT PRIMARY KEY,       -- "${kp_id}:${ord}"
  kp_id              INTEGER NOT NULL,
  ord                INTEGER NOT NULL DEFAULT 0,
  work_id            TEXT NOT NULL,          -- 指向 visual_works.id
  pinned_bundle_id   TEXT,                   -- 可选：锁定特定 bundle_id；NULL 表示自动跟随 work.head_bundle_id
  props              TEXT NOT NULL DEFAULT '{}', -- 本卡专属 JSON 参数（上限 64 KiB）
  poster_front_hash  TEXT,                   -- 可选：正面静态预览图 SHA-256
  poster_front_bytes INTEGER,
  poster_back_hash   TEXT,                   -- 可选：背面静态预览图 SHA-256
  poster_back_bytes  INTEGER,
  group_key          TEXT,                   -- 可选：防连刷分组键（默认 NULL 不分组）
  updated_at         INTEGER NOT NULL,
  UNIQUE (kp_id, ord),
  CHECK ((poster_front_hash IS NULL) = (poster_front_bytes IS NULL)),
  CHECK ((poster_back_hash IS NULL) = (poster_back_bytes IS NULL))
) WITHOUT ROWID;
CREATE INDEX visual_links_kp    ON visual_links (kp_id);
CREATE INDEX visual_links_work  ON visual_links (work_id);
CREATE INDEX visual_links_group ON visual_links (group_key) WHERE group_key IS NOT NULL;

-- 4. 交互复习事件侧表（同步表；不破坏 Anki 兼容的 revlog 结构）
CREATE TABLE review_events (
  revlog_id  INTEGER PRIMARY KEY,            -- 对应 revlog.id（冲突重编号或撤销时同步联动）
  bundle_id  TEXT NOT NULL,                  -- 当次实际运行的不可变 bundle_id
  work_id    TEXT NOT NULL,
  seed       TEXT NOT NULL,
  outcome    TEXT,                           -- 'correct' | 'incorrect' | 'completed' | NULL
  score_bps  INTEGER,                        -- 0..10000（千分比整数，避免同步层浮点校验问题）
  auto_rated INTEGER NOT NULL DEFAULT 0,     -- 1 表示由交互自动触发评分
  detail     TEXT,
  response   TEXT                            -- 限长 JSON
) WITHOUT ROWID;

-- 5. 本地设备缓存与离线固定表（不进同步）
CREATE TABLE blob_cache (
  hash       TEXT PRIMARY KEY,
  size       INTEGER NOT NULL,
  state      TEXT NOT NULL,                  -- 'ready' | 'missing' | 'downloading' | 'error'
  last_used  INTEGER NOT NULL                -- 内存聚合批量落盘，不在复习热路径单次写事务
) WITHOUT ROWID;

CREATE TABLE deck_offline_pins (
  deck_id    INTEGER PRIMARY KEY,
  pinned_at  INTEGER NOT NULL
) WITHOUT ROWID;
```

### 3.2 Blob 物理存储分层（物理合并，逻辑分离）

- **物理共享**：HTML 源码、`.glb` 3D 模型、图片、SVG、音频、静态预览图与传统 Anki 媒体共用同一套按 SHA-256 寻址的物理对象库（桌面/Web 用 OPFS/本地 MediaStore；云端用 `(space, hash)`）。
- **逻辑隔离**：可视化资产不写入 `media` 表，绝不污染 Anki 媒体检查与普通 `.apkg` 导出。
- **生命周期与撤销联动**：
  - 删除知识点或卡组时级联删除对应 `visual_links` 并记入 `UndoRecorder`，**不删除可能被其他卡共享的 `visual_works` / `visual_bundles`**；
  - 撤销复习评分（删 `revlog`）时联动删除对应 `review_events(revlog_id)`；
  - 移动端需同步修复 `packages/core/src/mobile/collection.ts` 原先传入 `item.id` 而非 `(item.kp_id, item.ord)` 解析可视化的缺陷，并规划将移动端附件从 SQLite Base64 逐步迁移至原生分片文件 Blob Store（流式下载 + 原生 SHA-256）。

### 3.3 队列防连刷语义（`group_key`）

- 仅当 `visual_links.group_key IS NOT NULL` 时生效；
- 在当日学习队列选取下一张卡时，优先将同 `group_key` 的其余待学卡片向后错开（避免在短时间内连出同一 3D 模型的 5 个部位互相剧透），不篡改 Anki 的 `review_items.queue = -2` 字段，不破坏 FSRS 对照测试。

---

## 4. 增量同步协议升级与大卡片性能优化

沿用 `/api/v1/commits`（不可变 OpLog）与 `/api/v1/blobs/{hash}`（SHA-256 去重仓库），升级以下关键闭环：

1. **逐表主键类型声明（修复现行硬编码校验）**：
   - 将 `packages/core/src/sync.ts` 与 `engine/sync.ts` 中的 `syncKeys` 升级为显式声明 `{ pk, type: "int" | "text" }`，彻底支持 `visual_bundles(id: text)`、`visual_works(id: text)`、`visual_links(slot: text)`、`review_events(revlog_id: int)`。
   - `applyBatch` 遇到旧历史 commit 中的 `presentations` 表记录时静默跳过，保证老开发库历史重放不炸。
2. **能力协商与服务端下发配额**：
   - `GET /api/v1/head` 新增 `capabilities`、`requiredFeatures`（如 `["visual-artifacts-v2"]`）以及 `limits: { mediaBytes, blobBytes }`（客户端不再硬编码 100 MB）。
   - 提供幂等 `ensureSyncTracking()`，在 Schema 升级时为已开启同步的老库自动补装新表 dirty 触发器。
3. **零阻塞同步 + 批量拉取接口**：
   - `syncApply(batch)` **直接落库 SQLite 行并将缺失的视觉 Blob 登记到 `blob_cache(state='missing')`**，不再因为等待几百张 HTML/预览图/大模型而卡死文本与 FSRS 排期同步；
   - 服务端新增 `POST /api/v1/blobs/batch`（按哈希数组打包返回总计 ≤ 4 MiB 的小 Blob，绕开 `60 req/s` 限流），客户端后台优先批量拉取今日待学队列的入口 HTML，其次按「固定离线卡组 → 今日待学大资产 → 按需/视口预览图」分级水合；
   - 资源未就绪或断网时无缝显示文字版正反面（+ 已有 Poster），**不阻塞、不白屏、答题中途不突换画布**。
4. **服务端事务内闭环校验 + 存活引用配额与延迟 GC**：
   - `apps/server/storage.go` 的 `applyChanges` 在同一事务内通过 `collectBlobRefs` 校验 `media`、`visual_bundles`（`entry_hash` + `assets.*`）、`visual_links`（`poster_*`）引用的所有 Blob 存在且大小匹配，并统一清除 `pending_media`（彻底堵死 30 天误删视觉资产漏洞）；
   - 配额按当前 `current_rows` 存活引用的唯一 SHA-256 字节总和计算；脱离 `current_rows` 超过缓冲期（如 30 天）的历史废弃大文件由维护任务安全 GC 并释放空间；新设备重放历史时跳过已 GC 的历史废弃 Blob。
5. **三方合并与同毫秒冲突联动**：
   - `visual_bundles` 不可变，按规范化内容判定等价（两端独立生成同内容包时取较早 `created_at`）；
   - `visual_works` 按较新 `updated_at` 推进 `head_bundle_id`；
   - `visual_links` 将 `(work_id, pinned_bundle_id, props, poster_*, group_key)` 作为原子单元合并；
   - `revlog` 同毫秒冲突重编号本地 `id` 时，同事务同步重编号 `review_events.revlog_id`。
6. **5 万卡 P95 < 100 ms 守卫**：
   - `Engine.study()` / `answer()` 保持纯同步 SQLite 查询（`ReviewCard` 只携带轻量 visual 元数据与哈希，严禁在 `answer()` 里异步读 OPFS）；
   - Web 端渲染层复用沙箱预热与 `StudyState.upNext` 预取下一张卡的 Blob。

---

## 5. 双格式导入导出（`.wgpkg` vs `.apkg`）

### 5.1 温故原生包 `.wgpkg`（ZIP + 版本化 NDJSON + 内容寻址 Blobs）

```text
deck-name.wgpkg
├── manifest.json            # formatVersion: 1, scope: 'backup'|'share', crtSecs, rolloverHour, exportedAt, counts
├── data/
│   ├── decks.ndjson
│   ├── presets.ndjson
│   ├── note_types.ndjson
│   ├── notes.ndjson         # knowledge_points（含全局 guid）
│   ├── visuals.ndjson       # visual_works + visual_bundles + visual_links（以 kp_guid + ord 关联）
│   ├── media.ndjson
│   └── progress.ndjson      # [仅勾选包含学习进度时输出] review_items + revlog + review_events
└── blobs/
    └── <sha256>             # HTML、.glb、静态预览图、传统媒体，按指纹去重
```

- 必须保留 `collection.crt` 时间基准（导入不同资料库时与 `.apkg` 一致进行 `dayShift` 偏移，防止到期日错乱）；
- 采用流式/分块写入与读取，支持大 `.glb` 卡组；
- 导入时按 SHA-256 自动去重、校验路径安全与哈希完整度，**若本机已有同名卡片则保留本机已有 FSRS 进度**；导入对话框展示清晰安全提示，导入后直接可运行（决策 5B）。

### 5.2 Anki 兼容包 `.apkg`

- 保持现有 `@wengu/anki` 写入管线与官方往返测试 100% 通过；
- 对带有可视化绑定的卡片：导出时仅在导出副本中按需附入静态预览图（若有）至对应正反面，完整保留文字正反面、普通媒体、FSRS 排期与 `revlog`，**绝不夹带温故私有 HTML/JS 或 `.glb` 模型**。

### 5.3 导出/导入界面清晰说明

- **导出弹窗**并排提供两个单选格式：
  - **温故卡组包（`.wgpkg` · 推荐）**：完整无损，保留全部 HTML 交互卡片、小游戏、3D 模型、附件与（可选）学习进度；适合个人完整备份与分享给温故用户。
  - **Anki 兼容包（`.apkg`）**：跨软件兼容，可直接导入 Anki；保留每张卡的文字版正反面、普通图片/音频与（可选）学习进度，交互与 3D 效果自动降级为文字版（附可选静态图）。
- 桌面端文件关联、拖放、导入/保存对话框白名单均同步支持 `.wgpkg` 与 `.apkg`。

---

## 6. AI 制卡工具契约（本机 MCP）

彻底替换旧 `set_visual_card` / `remove_visual_card`，提供以下清晰工具（同步嵌入 `wengu-mcp` 并更新 `agent.spec.ts`）：

1. **`create_artifact_card`**：一步创建或附加单张可视化卡（支持传入已有 `noteId` + 可选 `ord`，或新建带 `front`/`back` 文字的独立卡 + `html` + `libraries` + 可选 `assets` + 可选 `props` + 可选 `workTitle` + 可选 `groupKey`）。
2. **`create_visual_work`**：注册一个可复用的视觉作品（`title`、`html`、`libraries`、`assets`、`capabilities`、`propsHint`），返回 `workId` 与 `bundleId`。
3. **`update_visual_work`**：发布已有作品的新版本 `bundleId` 并推进 `head_bundle_id`（所有未锁定的绑定卡片自动升级）。
4. **`bind_visual_cards`**：将 1 张或多张卡片批量绑定到已有 `workId`（各自传不同 `props` 与可选 `groupKey`），原生支持重型 3D 模型与小游戏题库复用。
5. **`list_visual_works` / `get_visual_work`**：供 AI 检索已有作品（按标题与 `propsHint`），方便自然语言续制卡片或修改已有作品。
6. **`remove_visual_card`**：移除卡片的可视化绑定，保留底层文字版知识点与全部复习历史。

---

## 7. 大型重构验收标准与 10 张风格各异的示例卡

重构完成后，必须通过全部核心验证并构建可运行的本地 dev 版本，同时在 `examples/visual-cards/`（及 dev 内置一键加载示例卡组入口）交付 **10 张风格各异、真实高质量的 Artifact 记忆卡片**：

1. **纯 HTML/CSS 动态排版卡**：英语词源词根拆解与组合动画（零外库、极致排版美学）
2. **交互式 SVG 过程断点卡**：高中生物「神经冲动与动作电位」双联动 SVG 曲线 + 离子通道（重写版，展示纯 HTML+SVG 表达力）
3. **2D Canvas 物理仿真卡**：简谐振动 / 阻尼单摆实时相位与能量示波器
4. **代码 3D（Three.js）空间卡**：高中地理「黄赤交角 23.5° 与二至日昼夜长短」可旋转立体地球
5. **标准 `.glb` 3D 模型卡（作品复用卡 #1）**：程序化生成/CC0 合规的标准 `.glb` 立体几何/晶胞（或人体器官简化标准）模型，考第 1 个结构部位（`props.target`）
6. **共享作品复用卡（作品复用卡 #2）**：与第 5 张卡**共用同一个 `visual_work` 与 `.glb` 文件**，仅通过不同 `props` 考第 2 个结构部位 + 同 `group_key` 错开演示
7. **动态随机变体卡（`wengu.random()`）**：高中物理「洛伦兹力方向判断」每次复习随机正负电荷与磁场方向，翻面/切主题不跳题
8. **可玩键盘/触屏小游戏卡（验证决策 4B 自动评分）**：计算机「二分查找 / 栈与队列」互动闯关小游戏，通关/失败支持自动触发 FSRS 评分并可一键撤销
9. **D3 数据可视化交互卡**：概率统计「正态分布 68-95-99.7 经验法则」可拖拽区间积分直觉卡
10. **KaTeX 数学 + WebAudio 声学交互卡**：傅里叶级数谐波叠加（或乐理音程听辨）——展示离线 KaTeX 数学公式渲染、实时音频合成与离屏验证自动静音
