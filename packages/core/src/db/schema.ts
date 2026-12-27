import type { SqlDatabase } from "./driver.js";

/**
 * Schema migrations. Append-only: never edit a released migration, add a new one.
 * `schema_migrations` records every applied version; `migrate()` applies the missing ones in order,
 * each in its own transaction.
 */
export interface Migration {
  version: number;
  name: string;
  up(db: SqlDatabase): void;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial schema",
    up(db) {
      db.exec(`
-- Collection-level values (JSON-encoded): crt, mod, scm, usn, ls, config (Anki's), settings (Wengu's).
CREATE TABLE collection (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Anki note types. 'data' is the full @wengu/anki Notetype as JSON (fields, templates, css, extra).
CREATE TABLE note_types (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  kind  TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  data  TEXT NOT NULL
);

-- Deck option presets ('data' = DeckConfig JSON).
CREATE TABLE deck_presets (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  data  TEXT NOT NULL
);

-- Decks ('data' = Deck JSON without the daily counters, which live in columns because every answer updates them).
CREATE TABLE decks (
  id               INTEGER PRIMARY KEY,
  name             TEXT NOT NULL COLLATE NOCASE UNIQUE,
  kind             TEXT NOT NULL,
  preset_id        INTEGER,
  mtime            INTEGER NOT NULL,
  last_day_studied INTEGER NOT NULL DEFAULT 0,
  new_studied      INTEGER NOT NULL DEFAULT 0,
  review_studied   INTEGER NOT NULL DEFAULT 0,
  learning_studied INTEGER NOT NULL DEFAULT 0,
  ms_studied       INTEGER NOT NULL DEFAULT 0,
  data             TEXT NOT NULL
);

-- Knowledge points (an Anki note maps to one). Columns mirror Anki's notes table so nothing is lost.
CREATE TABLE knowledge_points (
  id           INTEGER PRIMARY KEY,
  guid         TEXT NOT NULL UNIQUE,
  note_type_id INTEGER NOT NULL,
  mtime        INTEGER NOT NULL,   -- unix seconds
  usn          INTEGER NOT NULL,
  tags         TEXT NOT NULL,      -- space-separated
  fields       TEXT NOT NULL,      -- field HTML joined by U+001F
  sort_field,                      -- as Anki stored it (text or integer), no affinity
  checksum     INTEGER NOT NULL,
  flags        INTEGER NOT NULL,
  data         TEXT NOT NULL,
  search_text  TEXT NOT NULL       -- plain text of all fields, lower-cased, for search
);
CREATE INDEX knowledge_points_note_type ON knowledge_points (note_type_id);
CREATE INDEX knowledge_points_mtime ON knowledge_points (mtime);
CREATE INDEX knowledge_points_sort ON knowledge_points (sort_field COLLATE NOCASE, id);

CREATE TABLE knowledge_point_tags (
  tag   TEXT NOT NULL COLLATE NOCASE,
  kp_id INTEGER NOT NULL,
  PRIMARY KEY (tag, kp_id)
) WITHOUT ROWID;
CREATE INDEX knowledge_point_tags_kp ON knowledge_point_tags (kp_id);

-- Tag registry (Anki's tags table: usn, collapsed state).
CREATE TABLE tags (
  name      TEXT PRIMARY KEY COLLATE NOCASE,
  usn       INTEGER,
  collapsed INTEGER NOT NULL DEFAULT 0
);

-- Substring search over field text (trigram: works for CJK; LIKE patterns use the index from 3 characters).
CREATE VIRTUAL TABLE knowledge_points_fts USING fts5(
  search_text, content = 'knowledge_points', content_rowid = 'id', tokenize = 'trigram'
);
CREATE TRIGGER knowledge_points_ai AFTER INSERT ON knowledge_points BEGIN
  INSERT INTO knowledge_points_fts (rowid, search_text) VALUES (new.id, new.search_text);
END;
CREATE TRIGGER knowledge_points_ad AFTER DELETE ON knowledge_points BEGIN
  INSERT INTO knowledge_points_fts (knowledge_points_fts, rowid, search_text) VALUES ('delete', old.id, old.search_text);
END;
CREATE TRIGGER knowledge_points_au AFTER UPDATE OF search_text ON knowledge_points BEGIN
  INSERT INTO knowledge_points_fts (knowledge_points_fts, rowid, search_text) VALUES ('delete', old.id, old.search_text);
  INSERT INTO knowledge_points_fts (rowid, search_text) VALUES (new.id, new.search_text);
END;

-- Review items (an Anki card maps to one): memory state and schedule. Columns mirror Anki's cards table;
-- 'data' is Anki's card data JSON (FSRS memory state s/d, dr, decay, lrt, pos, ...), kept verbatim.
CREATE TABLE review_items (
  id      INTEGER PRIMARY KEY,
  kp_id   INTEGER NOT NULL,
  deck_id INTEGER NOT NULL,
  ord     INTEGER NOT NULL,
  mtime   INTEGER NOT NULL,
  usn     INTEGER NOT NULL,
  type    INTEGER NOT NULL,
  queue   INTEGER NOT NULL,
  due     INTEGER NOT NULL,
  ivl     INTEGER NOT NULL,
  factor  INTEGER NOT NULL,
  reps    INTEGER NOT NULL,
  lapses  INTEGER NOT NULL,
  left    INTEGER NOT NULL,
  odue    INTEGER NOT NULL,
  odid    INTEGER NOT NULL,
  flags   INTEGER NOT NULL,
  data    TEXT NOT NULL
);
CREATE INDEX review_items_kp ON review_items (kp_id, ord);
CREATE INDEX review_items_deck_queue_due ON review_items (deck_id, queue, due);
CREATE INDEX review_items_queue_due ON review_items (queue, due);

-- Review log, as Anki's revlog (id = answer time in ms).
CREATE TABLE revlog (
  id       INTEGER PRIMARY KEY,
  card_id  INTEGER NOT NULL,
  usn      INTEGER NOT NULL,
  ease     INTEGER NOT NULL,
  ivl      INTEGER NOT NULL,
  last_ivl INTEGER NOT NULL,
  factor   INTEGER NOT NULL,
  taken    INTEGER NOT NULL,
  kind     INTEGER NOT NULL
);
CREATE INDEX revlog_card ON revlog (card_id, id);

-- Media: file name -> content hash; the bytes live in the media store (content-addressed), not here.
CREATE TABLE media (
  name     TEXT PRIMARY KEY,
  hash     TEXT NOT NULL,        -- SHA-256, lowercase hex
  size     INTEGER NOT NULL,
  sha1     TEXT,                 -- as given by the Anki manifest, if any
  position INTEGER NOT NULL,
  added_at INTEGER NOT NULL
);
CREATE INDEX media_hash ON media (hash);

-- Undo stack: row images taken before each undoable operation.
CREATE TABLE undo_steps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  payload    TEXT NOT NULL
);
`);
    },
  },
  {
    version: 2,
    name: "covering indexes for browse filters",
    up(db) {
      // Browse filters on items ("state", "deck") collect knowledge-point ids; with kp_id in the index that is an
      // index-only scan instead of one table lookup per item (state=review at 50k notes: 250 ms -> see bench).
      db.exec(`
DROP INDEX review_items_queue_due;
CREATE INDEX review_items_queue_due ON review_items (queue, due, kp_id);
DROP INDEX review_items_deck_queue_due;
CREATE INDEX review_items_deck_queue_due ON review_items (deck_id, queue, due, kp_id);
`);
    },
  },
  {
    version: 3,
    name: "incremental sync cursor and local before-images",
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS sync_state (
  space TEXT PRIMARY KEY, rev INTEGER NOT NULL, tip TEXT NOT NULL, pending TEXT,
  receiving INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sync_dirty (
  t TEXT NOT NULL, k NOT NULL, original TEXT NOT NULL, PRIMARY KEY(t,k)
) WITHOUT ROWID;`);
    },
  },
  {
    version: 4,
    name: "Artifact bundles, works, per-card links and interaction history",
    up(db) {
      db.exec(`
DROP TABLE IF EXISTS presentations;
DELETE FROM sync_dirty WHERE t='presentations';
DELETE FROM undo_steps WHERE payload LIKE '%"presentations":%';

-- 1. 不可变视觉包（同步表；内容寻址，同 id 严禁覆盖不同内容）
-- id = SHA-256(canonical_json({ format_version, entry_hash, libraries, assets, capabilities }))
CREATE TABLE IF NOT EXISTS visual_bundles (
  id             TEXT PRIMARY KEY,
  format_version INTEGER NOT NULL DEFAULT 1,
  entry_hash     TEXT NOT NULL,
  entry_bytes    INTEGER NOT NULL CHECK(entry_bytes BETWEEN 1 AND 524288),
  libraries      TEXT NOT NULL DEFAULT '[]',
  assets         TEXT NOT NULL DEFAULT '{}',
  capabilities   TEXT NOT NULL DEFAULT '{}',
  created_at     INTEGER NOT NULL
) WITHOUT ROWID;

-- 2. 可变作品表（同步表；供多卡复用并一键升级）
CREATE TABLE IF NOT EXISTS visual_works (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  head_bundle_id TEXT NOT NULL,
  props_hint     TEXT NOT NULL DEFAULT '{}',
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS visual_works_head ON visual_works (head_bundle_id);

-- 3. 卡片与视觉作品绑定（同步表；主键 slot = kp_id:ord）
-- 新建可视化卡统一为独立 Basic 单卡知识点（ord = 0）；存量多卡 Anki 笔记可精准绑到指定 ord
CREATE TABLE IF NOT EXISTS visual_links (
  slot               TEXT PRIMARY KEY,
  kp_id              INTEGER NOT NULL,
  ord                INTEGER NOT NULL DEFAULT 0,
  work_id            TEXT NOT NULL,
  pinned_bundle_id   TEXT,
  props              TEXT NOT NULL DEFAULT '{}',
  poster_front_hash  TEXT,
  poster_front_bytes INTEGER,
  poster_back_hash   TEXT,
  poster_back_bytes  INTEGER,
  group_key          TEXT,
  updated_at         INTEGER NOT NULL,
  UNIQUE (kp_id, ord),
  CHECK (slot = kp_id || ':' || ord AND ord >= 0 AND length(CAST(props AS BLOB)) <= 65536 AND json_valid(props)),

  CHECK ((poster_front_hash IS NULL) = (poster_front_bytes IS NULL)),
  CHECK ((poster_back_hash IS NULL) = (poster_back_bytes IS NULL))
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS visual_links_kp    ON visual_links (kp_id);
CREATE INDEX IF NOT EXISTS visual_links_work  ON visual_links (work_id);
CREATE INDEX IF NOT EXISTS visual_links_group ON visual_links (group_key) WHERE group_key IS NOT NULL;

-- 4. 交互复习事件侧表（同步表；不破坏 Anki 兼容的 revlog 结构）
CREATE TABLE IF NOT EXISTS review_events (
  revlog_id  INTEGER PRIMARY KEY,
  bundle_id  TEXT NOT NULL,
  work_id    TEXT NOT NULL,
  seed       TEXT NOT NULL,
  outcome    TEXT,
  score_bps  INTEGER CHECK(score_bps BETWEEN 0 AND 10000),
  auto_rated INTEGER NOT NULL DEFAULT 0,
  detail     TEXT,
  response   TEXT
) WITHOUT ROWID;

-- 5. 本地设备缓存与离线固定表（不进同步）
CREATE TABLE IF NOT EXISTS blob_cache (
  hash       TEXT PRIMARY KEY,
  size       INTEGER NOT NULL,
  state      TEXT NOT NULL,
  last_used  INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS deck_offline_pins (
  deck_id    INTEGER PRIMARY KEY,
  pinned_at  INTEGER NOT NULL
) WITHOUT ROWID;
`);
    },
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

export function currentSchemaVersion(db: SqlDatabase): number {
  const exists = db.value("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
  if (!exists) return 0;
  return Number(db.value("SELECT coalesce(max(version), 0) FROM schema_migrations") ?? 0);
}

/** Applies pending migrations. Returns the versions applied. Refuses databases from a newer Wengu. */
export function migrate(db: SqlDatabase, migrations: readonly Migration[] = MIGRATIONS, now = Date.now()): number[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)");
  const current = currentSchemaVersion(db);
  const latest = migrations.length ? migrations[migrations.length - 1]!.version : 0;
  if (current > latest) throw new Error(`database schema version ${current} is newer than this Wengu (${latest}); update the app`);
  const applied: number[] = [];
  for (const m of migrations) {
    if (m.version <= current) continue;
    db.transaction(() => {
      m.up(db);
      db.run("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)", [m.version, m.name, now]);
    });
    applied.push(m.version);
  }
  return applied;
}
