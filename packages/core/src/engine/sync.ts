import { noteSortFieldAndChecksum, type Notetype } from "@wengu/anki";
import type { SqlDatabase } from "../db/driver.js";
import { bundleId, insertBundle, collectUnusedBundles } from "./visual.js";
import { collectBlobRefs, mediaHashes, syncKeys, type SyncBatch, type SyncHead, type SyncRow, type SyncTable } from "../sync.js";
import { searchText, splitTags } from "./text.js";
import { stockNoteType } from "./defaults.js";

const tables = Object.keys(syncKeys) as SyncTable[];
const columns = (db: SqlDatabase, table: SyncTable) => db.all<{ name: string }>(`PRAGMA table_info(${table})`).map(r => r.name);
type Key = string | number;
interface State extends SyncHead { pending: string | null }
const state = (db: SqlDatabase) => db.get<State>("SELECT * FROM sync_state");
const same = (a: SyncRow | null, b: SyncRow | null) =>
  a === b || !!(a && b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]));
function requireSync(ok: unknown, message = "Invalid sync batch"): asserts ok {
  if (!ok) throw new Error(message);
}

function read(db: SqlDatabase, table: SyncTable, key: Key) {
  return db.get<SyncRow>(`SELECT * FROM ${table} WHERE ${syncKeys[table].pk}=?`, [key]) ?? null;
}

// Installed only for an opted-in collection. The first before-image survives repeated
// edits and process death. SQL identifiers come exclusively from the local schema.
function track(db: SqlDatabase, table: SyncTable, seed: boolean) {
  const pk = syncKeys[table].pk;
  const old = columns(db, table).map(c => `'${c}',OLD.${c}`).join(",");
  if (seed) db.exec(`INSERT INTO sync_dirty(t,k,original) SELECT '${table}',${pk},'null' FROM ${table}`);
  for (const op of ["INSERT", "UPDATE", "DELETE"]) {
    const key = `${op === "INSERT" ? "NEW" : "OLD"}.${pk}`;
    db.exec(`CREATE TRIGGER IF NOT EXISTS sync_${table}_${op} AFTER ${op} ON ${table}
      WHEN (SELECT receiving FROM sync_state)=0
      BEGIN
        INSERT INTO sync_dirty(t,k,original) VALUES ('${table}',${key},${op === "INSERT" ? "'null'" : "json_object(" + old + ")"})
        ON CONFLICT(t,k) DO NOTHING;
      END;`);
  }
}

// The first-run picker saves a stock template even if the user never made a card.
// Only treat unchanged, generated templates as safe to join to an existing library.
function stockKind(row: SyncRow) {
  return (["basic", "basic-reversed", "cloze"] as const).find(kind => {
    const stock = stockNoteType(kind, Number(row.id), Number(row.mtime));
    return row.name === stock.name && row.kind === stock.kind && row.data === JSON.stringify(stock);
  });
}

export function ensureSyncTracking(db:SqlDatabase){
  if(!state(db))return;
  db.transaction(()=>{
    for(const t of tables)track(db,t,false);
  });
}

export function syncStart(db: SqlDatabase, head: SyncHead): SyncHead {
  requireSync(typeof head.space === "string" && /^[a-f0-9-]{32,36}$/.test(head.space) &&
    Number.isSafeInteger(head.rev) && head.rev >= 0 && typeof head.tip === "string" && (head.rev ? head.tip.length === 36 : !head.tip), "Invalid sync server");
  requireSync(!head.requiredFeatures?.some(f=>f!=="visual-artifacts-v2"),"Unsupported sync feature");
  const current = state(db);
  if (current) {
    requireSync(current.space === head.space && head.rev >= current.rev && (head.rev !== current.rev || head.tip === current.tip), "Sync history mismatch");
    return { space: current.space, rev: current.rev, tip: current.tip };
  }
  const local = tables.some(t => t !== "collection" && t !== "note_types" && db.value(`SELECT 1 FROM ${t} LIMIT 1`)) ||
    db.all<SyncRow>("SELECT * FROM note_types").some(row => !stockKind(row));
  requireSync(!local || !head.rev, "Both collections contain data");
  const start = { space: head.space, rev: 0, tip: "" };
  // Don't let an unused new browser initialize a server ahead of the desktop.
  if (!local && !head.rev) return start;
  db.transaction(() => {
    db.run("INSERT INTO sync_state(space,rev,tip) VALUES (?,0,'')", [head.space]);
    for (const table of tables) track(db, table, !head.rev);
  });
  return start;
}

// A rejected import stays dirty. Only publish scheduling changes for cards
// already present on the peer. Never send a new note without its attachments.
function existingReviews(db: SqlDatabase, pending: SyncBatch): SyncBatch["changes"] {
  const changes: SyncBatch["changes"] = [];
  const known = new Set<number>();
  const originals = new Map(db.all<{ t: string; k: Key; original: string }>(
    "SELECT t,k,original FROM sync_dirty WHERE t IN ('decks','review_items','revlog') AND original!='null'",
  ).map(r => [r.t + ":" + r.k, r.original]));
  for (const [table, key, row] of pending.changes) {
    if (table !== "review_items" && table !== "decks" || !row) continue;
    const original = originals.get(table + ":" + key);
    if (!original) continue;
    const base = JSON.parse(original) as SyncRow;
    if (table === "review_items") known.add(Number(key));
    const fields = table === "decks" ? ["last_day_studied", ...counters] :
      [...schedule, "reps", "lapses", "mtime", "usn"];
    const updated = { ...base };
    for (const field of fields) updated[field] = row[field]!;
    if (!same(base, updated)) changes.push([table, key, updated]);
  }
  for (const [table, key, row] of pending.changes) {
    if (table !== "revlog") continue;
    const previous = row ?? JSON.parse(originals.get("revlog:" + key) ?? "null");
    if (previous && known.has(Number(previous.card_id))) changes.push([table, key, row]);
  }
  return changes;
}

export function syncPrepare(db: SqlDatabase, rejectedImport?: string): SyncBatch | null {
  const s = state(db);
  if (!s) return null;
  if (rejectedImport) {
    requireSync(s.pending);
    const pending = JSON.parse(s.pending) as SyncBatch;
    requireSync(pending.id === rejectedImport && mediaHashes(pending).length);
    return db.transaction(() => {
      const changes = s.rev ? existingReviews(db, pending) : [];
      const batch = changes.length ? { ...pending, id: crypto.randomUUID(), changes } : null;
      db.run("UPDATE sync_state SET pending=?", [batch ? JSON.stringify(batch) : null]);
      return batch;
    });
  }
  if (s.pending) return JSON.parse(s.pending);
  if (!db.value("SELECT 1 FROM sync_dirty LIMIT 1")) return null;
  return db.transaction(() => {
    const changes: SyncBatch["changes"] = [];
    for (const table of tables) {
      const dirty = db.all<{ k: Key; original: string }>("SELECT k,original FROM sync_dirty WHERE t=?", [table]);
      for (const { k, original } of dirty) {
        const row = read(db, table, k);
        if (same(row, JSON.parse(original))) db.run("DELETE FROM sync_dirty WHERE t=? AND k=?", [table, k]);
        else changes.push([table, k, row]);
      }
    }
    if (!changes.length) return null;
    const batch: SyncBatch = { v: 1, space: s.space, base: s.rev, parent: s.tip, id: crypto.randomUUID(), changes };
    db.run("UPDATE sync_state SET pending=?", [JSON.stringify(batch)]);
    return batch;
  });
}

const counters = ["new_studied", "review_studied", "learning_studied", "ms_studied"];
const schedule = ["type", "queue", "due", "ivl", "factor", "left", "data"];
function merge(db: SqlDatabase, table: SyncTable, base: SyncRow | null, local: SyncRow | null, remote: SyncRow | null) {
  if(local && remote && table==="visual_bundles"){
    requireSync(bundleId(local)===bundleId(remote) && local.entry_bytes===remote.entry_bytes);
    return Number(local.created_at)<Number(remote.created_at)?local:remote;
  }
  if((table==="visual_works"||table==="visual_links") && local && remote)
    return Number(local.updated_at)>Number(remote.updated_at)?local:remote;
  if (same(local, base)) return remote;
  if (same(remote, base) || same(local, remote) && !["review_items", "decks"].includes(table)) return local;
  requireSync(base && local && remote, "Sync conflict");
  const row = { ...remote };
  for (const key of Object.keys(local)) if (local[key] !== base[key]) row[key] = local[key]!;
  if (table === "knowledge_points") {
    const split = (r: SyncRow) => String(r.fields).split("\x1f");
    const before = split(base), other = split(remote);
    const fields = split(local).map((f, i) => f === before[i] ? other[i]! : f);
    const nt = JSON.parse(String(db.value("SELECT data FROM note_types WHERE id=?", [row.note_type_id!]))) as Notetype;
    const { sortField, checksum } = noteSortFieldAndChecksum({ fields }, nt);
    Object.assign(row, { fields: fields.join("\x1f"), sort_field: sortField, checksum, search_text: searchText(fields) });
  }
  if (table === "decks") {
    const day = Math.max(Number(local.last_day_studied), Number(remote.last_day_studied));
    row.last_day_studied = day;
    for (const key of counters) {
      const count = (r: SyncRow) => r.last_day_studied === day ? Number(r[key]) : 0;
      row[key] = Math.max(0, count(local) + count(remote) - count(base));
    }
  }
  if (table === "review_items") {
    const pick = local.reps !== base.reps && (remote.reps === base.reps ||
      (Number(local.reps) >= Number(base.reps) && Number(local.mtime) >= Number(remote.mtime))) ? local : remote;
    if (local.reps !== base.reps || remote.reps !== base.reps) {
      for (const k of schedule) row[k] = pick[k]!;
      if (local.queue === -1 || remote.queue === -1) row.queue = -1;
    }
    for (const k of ["reps", "lapses"]) row[k] = Math.max(0, Number(local[k]) + Number(remote[k]) - Number(base[k]));
  }
  return row;
}

function write(db: SqlDatabase, table: SyncTable, key: Key, cols: string[], row: SyncRow | null) {
  const pk = syncKeys[table].pk;
  if (!row) db.run(`DELETE FROM ${table} WHERE ${pk}=?`, [key]);
  else {
    const updates = cols.filter(c => c !== pk).map(c => `${c}=excluded.${c}`);
    db.run(`INSERT INTO ${table} (${cols}) VALUES (${cols.map(() => "?")}) ON CONFLICT(${pk}) DO UPDATE SET ${updates}`, cols.map(c => row[c]!));
  }
  if (table === "knowledge_points") {
    db.run("DELETE FROM knowledge_point_tags WHERE kp_id=?", [key]);
    if (row) for (const t of splitTags(String(row.tags))) db.run("INSERT OR IGNORE INTO knowledge_point_tags(tag,kp_id) VALUES (?,?)", [t, key]);
  }
}

export function applyBatch(db: SqlDatabase, batch: SyncBatch): boolean {
  const s = state(db);
  requireSync(s && batch.v === 1 && batch.space === s.space && batch.id?.length === 36 && Array.isArray(batch.changes));
  if (batch.id === s.tip && batch.base + 1 === s.rev) return false;
  requireSync(batch.base === s.rev && batch.parent === s.tip, "Sync history mismatch");
  const own = s.pending !== null && (JSON.parse(s.pending) as SyncBatch).id === batch.id;
  if (!own && !s.rev) requireSync(!db.value("SELECT 1 FROM sync_dirty WHERE t!='collection' LIMIT 1"), "Both collections contain data");
  if (own) requireSync(s.pending === JSON.stringify(batch));
  mediaHashes(batch);
  const schema = new Map<SyncTable, string[]>();
  const seen = new Set<string>();
  db.run("UPDATE sync_state SET receiving=1");
  if (!own && !s.rev) {
    for (const row of db.all<SyncRow>("SELECT * FROM note_types")) {
      const kind = stockKind(row);
      requireSync(kind, "Both collections contain data");
      if (batch.changes.some(([t, , r]) => t === "note_types" && r && stockKind(r) === kind)) {
        // Adopt the server's identical template under its canonical ID.
        db.run("DELETE FROM note_types WHERE id=?", [row.id!]);
      } else {
        db.run("INSERT INTO sync_dirty VALUES ('note_types',?,'null')", [row.id!]);
      }
    }
  }
  // An offline pin can race another device moving the work head. Preserve
  // deleted manifests until the merged set of live links is known.
  const removed = new Map<string,SyncRow>();
  const visualChanges = !own && batch.changes.some(([t])=>t==="visual_links" || t==="visual_works" || t==="visual_bundles");
  if (visualChanges) {
    for (const row of db.all<{k:string;original:string}>("SELECT k,original FROM sync_dirty WHERE t='visual_bundles' AND original!='null'"))
      removed.set(row.k,JSON.parse(row.original));
  }
  // Resolve revlog collisions before processing their dependent event rows.
  const reserved=new Set(batch.changes.filter(([t])=>t==="revlog").map(([,k])=>k));
  for (const [t, k, remote] of [...batch.changes].sort(([a],[b])=>Number(a==="review_events")-Number(b==="review_events"))) {
    if(String(t)==="presentations") continue;
    requireSync(typeof t === "string" && Object.hasOwn(syncKeys, t) &&
      (syncKeys[t].type === "int" ? Number.isSafeInteger(k) : typeof k === "string") && !seen.has(t + ":" + k));
    seen.add(t + ":" + k);
    if (!schema.has(t)) schema.set(t, columns(db, t));
    const cols = schema.get(t)!;
    requireSync(remote === null || (remote[syncKeys[t].pk] === k && cols.length === Object.keys(remote).length &&
      cols.every(c => remote[c] === null || typeof remote[c] === "string" || Number.isSafeInteger(remote[c]))));
    if (!own && t==="visual_bundles" && !remote) {
      const old = read(db,t,k);
      if (old) removed.set(String(k),old);
    }
    if(remote && t==="visual_bundles"){
      requireSync(bundleId(remote)===k && (!read(db,t,k) || read(db,t,k)?.entry_bytes===remote.entry_bytes));
    }
    if(!own && t.startsWith("visual_"))for(const [hash,size] of collectBlobRefs(t,remote)){
      db.run("INSERT OR IGNORE INTO blob_cache VALUES (?,?,'missing',0)",[hash,size]);
    }
    const dirty = db.value("SELECT original FROM sync_dirty WHERE t=? AND k=?", [t, k]);
    let next = remote;
    if (dirty !== undefined) {
      const base = JSON.parse(String(dirty)) as SyncRow | null;
      const local = read(db, t, k);
      if (own) next = local;
      else if (t === "revlog" && !base && local && remote) {
        let id = Number(k) + 1;
        while (read(db, "revlog", id)||reserved.has(id)) id++;
        if(read(db,"review_events",k)){
          db.run("UPDATE review_events SET revlog_id=? WHERE revlog_id=?",[id,k]);
          db.run("DELETE FROM sync_dirty WHERE t='review_events' AND k=?",[k]);
          db.run("INSERT INTO sync_dirty VALUES ('review_events',?,'null')",[id]);
        }
        write(db, t, id, cols, { ...local, id });
        db.run("INSERT INTO sync_dirty VALUES ('revlog',?,'null')", [id]);
      } else next = merge(db, t, base, local, remote);
      if (same(next, remote)) db.run("DELETE FROM sync_dirty WHERE t=? AND k=?", [t, k]);
      else db.run("UPDATE sync_dirty SET original=? WHERE t=? AND k=?", [JSON.stringify(remote), t, k]);
    }
    if (!own) write(db, t, k, cols, next);
  }
  if (!own) db.exec("DELETE FROM undo_steps");
  db.run("UPDATE sync_state SET rev=rev+1,tip=?,pending=NULL,receiving=0", [batch.id]);
  if (visualChanges) {
    // Tracking is live again. Republish any still-referenced manifest and
    // remove the losing version of a concurrently edited work.
    for (const [id,row] of removed) {
      if (!read(db,"visual_bundles",id) && db.value(`SELECT 1 FROM visual_works WHERE head_bundle_id=?
        UNION ALL SELECT 1 FROM visual_links WHERE pinned_bundle_id=? LIMIT 1`,[id,id])) insertBundle(db,row);
    }
    collectUnusedBundles(db);
  }
  return !own;
}
