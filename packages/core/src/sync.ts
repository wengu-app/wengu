/** Wire format. Only the fixed tables below can be written by a peer. */
const int = {pk:"id",type:"int"} as const;
const text = (pk:string)=>({pk,type:"text"} as const);
export const syncKeys = {
  collection:text("key"), note_types:int, deck_presets:int, decks:int, tags:text("name"),
  knowledge_points:int, review_items:int, revlog:int, media:text("name"),
  visual_bundles:text("id"),visual_works:text("id"),visual_links:text("slot"),review_events:{pk:"revlog_id",type:"int"},
} as const;
export type SyncTable = keyof typeof syncKeys;
export type SyncRow = Record<string, string | number | null>;
export type Change = [SyncTable, string | number, SyncRow | null];
export interface SyncHead { capabilities?:string[];requiredFeatures?:string[];limits?:{mediaBytes:number;blobBytes:number}; space: string; rev: number; tip: string; mediaBytes?: number; upload?: { id: string; next: number } }
export interface SyncBatch { v: 1; space: string; base: number; parent: string; id: string; changes: Change[] }
export function collectBlobRefs(table:string,row:SyncRow|null){
  const refs = new Map<string,number>();
  function add(hash:unknown,size:unknown){
    if(typeof hash!=="string" || !/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid media hash");
    if(typeof size!=="number" || !Number.isSafeInteger(size) || size<0 || refs.has(hash)&&refs.get(hash)!==size) throw Error("Invalid media size");
    refs.set(hash,size);
  }
  if(row){
    if(table==="media")add(row.hash,row.size);
    if(table==="visual_bundles"){
      add(row.entry_hash,row.entry_bytes);
      for(const a of Object.values(JSON.parse(String(row.assets)) as Record<string,{hash:string;size:number}>))add(a.hash,a.size);
    }
    if(table==="visual_links")for(const side of ["front","back"]){
      const key="poster_"+side;
      if(row[key+"_hash"]!=null)add(row[key+"_hash"],row[key+"_bytes"]);
    }
  }
  return refs;
}
export function mediaHashes(batch:SyncBatch,includeVisual=true){
  return [...new Set(batch.changes.flatMap(([t,,row])=>includeVisual||t==="media"?[...collectBlobRefs(t,row).keys()]:[]))];
}

// The native JS engines do not require TextEncoder. Two million UTF-16 units
// take at most 6 MiB on the wire, even after escaping quotes in the envelope.
export function* commitBodies(batch: SyncBatch, head: SyncHead): Generator<string> {
  const raw = JSON.stringify(batch);
  const chunk = 2 << 20;
  if (head.mediaBytes === undefined || raw.length <= chunk) {
    yield raw;
    return;
  }
  const { id, space, base, parent } = batch;
  const next = head.upload?.id === id ? head.upload.next : 0;
  if (!Number.isSafeInteger(next) || next < 0 || next >= 128) throw Error("Invalid upload cursor");
  for (let start = 0, part = 0; start < raw.length; part++) {
    let end = Math.min(start + chunk, raw.length);
    const last = raw.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    const more = end < raw.length;
    if (!more && part < next) throw Error("Invalid upload cursor");
    if (part >= next) yield JSON.stringify({ v: 2, id, space, base, parent, part, more, data: raw.slice(start, end) });
    start = end;
  }
}

export type MediaBlock = "mediaLimit" | "attachmentLarge";
// Probe first only when existing cloud files could make the difference.
// No PUT is sent if this import cannot fit. Aliases count once by SHA-256.
export function* checkMedia(batch: SyncBatch, head: SyncHead): Generator<string, MediaBlock | undefined, boolean> {
  if (head.mediaBytes === undefined) return;
  const sizes = new Map<string, number>();
  for (const [table, , row] of batch.changes) {
    for(const [hash,size] of collectBlobRefs(table,row)) sizes.set(hash,size);
  }
  const limit = head.limits?.mediaBytes ?? 100_000_000;
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  if (total > limit) return "mediaLimit";
  for (const size of sizes.values()) if (size > (head.limits?.blobBytes ?? 32 << 20)) return "attachmentLarge";
  // Replacing a row can release just as many bytes in this same commit.
  // Only the server can price the final set of live references.
  if (head.capabilities?.includes("visual-artifacts-v2")) return;
  let used = head.mediaBytes;
  if (used + total > limit) {
    for (const [hash, size] of sizes) {
      if (!(yield hash)) used += size;
      if (used > limit) return "mediaLimit";
    }
  }
}
