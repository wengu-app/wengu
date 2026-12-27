import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import type { SqlDatabase } from "../db/driver.js";
import type { AnswerInput, AssetRef, VisualBinding, VisualPresentation, VisualWork, WorkInput } from "../types.js";
import type { Engine } from "./engine.js";
import { LINK_INSERT, type ItemRow } from "./rows.js";
import { collectBlobRefs, type SyncRow } from "../sync.js";

export function canonical(value:unknown):string {
  return JSON.stringify(value,(_,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
}
export function bundleId(r:SyncRow){
  const {format_version,entry_hash}=r;
  const libraries=JSON.parse(String(r.libraries)),assets=JSON.parse(String(r.assets)),capabilities=JSON.parse(String(r.capabilities));
  if(format_version!==1 || !Array.isArray(libraries) || !assets || !capabilities) throw Error("Invalid Artifact manifest");
  return bytesToHex(sha256(canonical({format_version,entry_hash,libraries,assets,capabilities})));
}
export function insertBundle(db:SqlDatabase,r:SyncRow){
  if(bundleId(r)!==r.id) throw Error("Invalid bundle digest");
  db.run(`INSERT INTO visual_bundles VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET created_at=min(created_at,excluded.created_at)`,
    [r.id,r.format_version!,r.entry_hash!,r.entry_bytes!,r.libraries!,r.assets!,r.capabilities!,r.created_at!]);
}

const fields="w.id AS workId,w.title,b.id AS bundleId,w.props_hint AS propsHint,b.entry_hash AS entryHash,b.libraries,b.assets,b.capabilities";
function unpack(r:SyncRow): VisualWork {
  return {workId:String(r.workId),title:String(r.title),bundleId:String(r.bundleId),entryHash:String(r.entryHash),
    propsHint:JSON.parse(String(r.propsHint)),libraries:JSON.parse(String(r.libraries)),
    assets:JSON.parse(String(r.assets)),capabilities:JSON.parse(String(r.capabilities))};
}
export function works(db:SqlDatabase){
  return db.all<SyncRow>(`SELECT ${fields} FROM visual_works w JOIN visual_bundles b ON b.id=w.head_bundle_id ORDER BY w.updated_at DESC`).map(unpack);
}
export function cards(db:SqlDatabase,kpId:number,ord?:number):VisualPresentation[]{
  return db.all<SyncRow>(`SELECT ${fields},l.* FROM visual_links l JOIN visual_works w ON w.id=l.work_id
    JOIN visual_bundles b ON b.id=coalesce(l.pinned_bundle_id,w.head_bundle_id)
    WHERE l.kp_id=? ${ord===undefined?"ORDER BY l.ord":"AND l.ord=?"}`,ord===undefined?[kpId]:[kpId,ord])
    .map(r=>({...unpack(r),kind:"artifact",kpId,ord:Number(r.ord),props:JSON.parse(String(r.props)),
      groupKey:r.group_key as string|null,posterFront:r.poster_front_hash as string|null,posterBack:r.poster_back_hash as string|null}));
}
export async function save(e:Engine,input:WorkInput){
  const html=new TextEncoder().encode(input.html);
  if(!input.title.trim() || !html.length || html.length>524288) throw Error("Invalid title or HTML size");
  const id=input.workId??crypto.randomUUID();
  if(input.workId && !e.db.value("SELECT 1 FROM visual_works WHERE id=?",[id])) throw Error("Unknown work");
  const now=e.clock.now();
  const put=async(data:Uint8Array)=>{
    const hash=bytesToHex(sha256(data));
    await e.media.put(hash,data);
    return hash;
  };
  const assets:Record<string,AssetRef>=Object.create(null);
  for(const [name,a] of Object.entries(input.assets??{})){
    if(!name || /[\\/\x00]/.test(name) || name===".." || !a.mime) throw Error("Invalid asset");
    assets[name]={hash:await put(a.data),size:a.data.length,mime:a.mime};
  }
  const bundle={format_version:1,entry_hash:await put(html),entry_bytes:html.length,
    libraries:canonical([...new Set(input.libraries)].sort()),assets:canonical(assets),capabilities:canonical(input.capabilities??{}),created_at:now};
  const hash=bundleId(bundle);
  e.db.transaction(()=>{
    insertBundle(e.db,{...bundle,id:hash});
    for(const [key,size] of collectBlobRefs("visual_bundles",bundle)) e.db.run("INSERT OR REPLACE INTO blob_cache VALUES (?,?,'ready',?)",[key,size,now]);
    e.db.run(`INSERT INTO visual_works VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,
      head_bundle_id=excluded.head_bundle_id,props_hint=excluded.props_hint,updated_at=max(updated_at+1,excluded.updated_at)`,
      [id,input.title,hash,canonical(input.propsHint??{}),now,now]);
    collectUnusedBundles(e.db);
    e.touch();
  });
  return works(e.db).find(w=>w.workId===id)!;
}
export function bind(e:Engine,id:string,bindings:VisualBinding[]){
  return e.undoable("Set visual card",undo=>{
    if(!e.db.value("SELECT 1 FROM visual_works WHERE id=?",[id])) throw Error("Unknown work");
    for(const {kpId,ord=0,props={},groupKey,pinnedBundleId,posterFront:f,posterBack:b} of bindings){
      if(!e.db.value("SELECT 1 FROM review_items WHERE kp_id=? AND ord=?",[kpId,ord])) throw Error("Unknown card");
      if(pinnedBundleId && !e.db.value("SELECT 1 FROM visual_bundles WHERE id=?",[pinnedBundleId])) throw Error("Unknown bundle");
      const slot=kpId+":"+ord;
      undo.link(slot);
      e.db.run("DELETE FROM visual_links WHERE slot=?",[slot]);
      e.db.run(LINK_INSERT,[slot,kpId,ord,id,pinnedBundleId??null,canonical(props),f?.hash??null,f?.size??null,b?.hash??null,b?.size??null,groupKey||null,e.clock.now()]);
    }
    e.touch();
    return bindings.length;
  });
}
export function record(db:SqlDatabase,row:ItemRow,id:number,a:NonNullable<AnswerInput["interaction"]>){
  const card=cards(db,row.kp_id,row.ord)[0];
  if(!card || a.workId!==card.workId || a.bundleId!==card.bundleId || !["correct","incorrect","completed"].includes(a.outcome)) throw Error("Invalid interaction");
  const response=JSON.stringify(a.response);
  db.run("INSERT INTO review_events VALUES (?,?,?,?,?,?,?,?,?)",[id,a.bundleId,a.workId,a.seed,a.outcome,
    a.score===undefined?null:Math.round(10000*a.score),a.autoRate?1:0,a.detail?.slice(0,1024)??null,
    response && response.length<=16384?response:null]);
}
export function pending(e:Engine){
  const t=e.timing();
  const missing=new Map(e.db.all<{hash:string;size:number}>("SELECT hash,size FROM blob_cache WHERE state!='ready'").map(r=>[r.hash,r]));
  if(!missing.size)return [];
  const evicted = new Set(e.db.values("SELECT hash FROM blob_cache WHERE state='evicted'").map(r=>String(r[0])));
  const priority=new Map<string,number>();
  for(const r of e.db.all<SyncRow>(`SELECT b.*,l.poster_front_hash,l.poster_back_hash,p.deck_id AS pinned,
    (i.queue=0 OR (i.queue IN (2,3) AND i.due<=?) OR (i.queue IN (1,4) AND i.due<?)) AS due
    FROM visual_links l JOIN review_items i USING(kp_id,ord) JOIN visual_works w ON w.id=l.work_id
    JOIN visual_bundles b ON b.id=coalesce(l.pinned_bundle_id,w.head_bundle_id)
    LEFT JOIN deck_offline_pins p ON p.deck_id=i.deck_id`,[t.today,t.nextDayAtMs/1000])){
    const add=(key:unknown,n:number)=>{const h=String(key);if(missing.has(h))priority.set(h,Math.min(priority.get(h)??99,n))};
    add(r.entry_hash,r.due?0:2);
    const rank=r.pinned?1:r.due?3:4;
    for(const a of Object.values(JSON.parse(String(r.assets)) as Record<string,AssetRef>))add(a.hash,rank);
    add(r.poster_front_hash,rank);add(r.poster_back_hash,rank);
  }
  // A work need not have a card yet. A pinned version can also hide its head.
  for (const row of e.db.all<SyncRow>(`SELECT b.* FROM visual_bundles b
    JOIN visual_works w ON w.head_bundle_id=b.id`)) {
    for (const [hash] of collectBlobRefs("visual_bundles",row))
      if (missing.has(hash) && !priority.has(hash)) priority.set(hash,hash===row.entry_hash ? 2 : 4);
  }
  return [...priority].filter(([hash,rank])=>rank<4 || !evicted.has(hash)).sort((a,b)=>a[1]-b[1]).map(([h])=>missing.get(h)!);
}

// Historical review_events identify the version, but do not own its bytes.
// Ordinary DELETEs are observed by the same sync triggers as other edits.
export function collectUnusedBundles(db: SqlDatabase) {
  db.run(`DELETE FROM visual_bundles
    WHERE NOT EXISTS (SELECT 1 FROM visual_works WHERE head_bundle_id=visual_bundles.id)
      AND NOT EXISTS (SELECT 1 FROM visual_links WHERE pinned_bundle_id=visual_bundles.id)`);
}

export async function prune(e: Engine, maxBytes: number) {
  const db = e.db;
  let bytes = Number(db.value("SELECT coalesce(sum(size),0) FROM blob_cache WHERE state='ready'"));
  if (bytes <= maxBytes || !db.value("SELECT rev FROM sync_state")) return 0;
  const keep = new Set(db.values("SELECT hash FROM media UNION SELECT entry_hash FROM visual_bundles").map(r=>String(r[0])));
  const candidates = new Set<string>();
  const t = e.timing();
  for (const row of db.all<SyncRow>(`SELECT b.*, l.*, (p.deck_id IS NOT NULL OR i.queue=0
    OR (i.queue IN (2,3) AND i.due<=?) OR (i.queue IN (1,4) AND i.due<?)
    OR EXISTS (SELECT 1 FROM sync_dirty WHERE (t='visual_bundles' AND k=b.id)
      OR (t='visual_links' AND k=l.slot) OR (t='visual_works' AND k=w.id))) AS protected
    FROM visual_links l JOIN review_items i USING(kp_id,ord) JOIN visual_works w ON w.id=l.work_id
    JOIN visual_bundles b ON b.id=coalesce(l.pinned_bundle_id,w.head_bundle_id)
    LEFT JOIN deck_offline_pins p ON p.deck_id=i.deck_id`,[t.today,t.nextDayAtMs/1000])) {
    for (const table of ["visual_bundles","visual_links"]) {
      for (const [hash,size] of collectBlobRefs(table,row)) {
        if (row.protected) keep.add(hash);
        else if (size > 512 * 1024) candidates.add(hash);
      }
    }
  }
  // A future card can share bytes with an unbound, not-yet-uploaded work.
  for (const row of db.all<SyncRow>(`SELECT b.* FROM visual_bundles b JOIN sync_dirty d ON d.t='visual_bundles' AND d.k=b.id`))
    for (const [hash] of collectBlobRefs("visual_bundles",row)) keep.add(hash);
  let freed = 0;
  for (const {hash,size} of db.all<{hash:string;size:number}>(
    "SELECT hash,size FROM blob_cache WHERE state='ready' ORDER BY last_used,hash")) {
    if (bytes <= maxBytes) break;
    if (!candidates.has(hash) || keep.has(hash)) continue;
    db.run("UPDATE blob_cache SET state='evicted' WHERE hash=?", [hash]);
    await e.media.delete(hash);
    bytes -= size;
    freed += size;
  }
  return freed;
}
