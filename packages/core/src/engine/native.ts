import {parseCardData} from "@wengu/anki";
import { Zip, ZipPassThrough, Unzip, UnzipInflate, strToU8 } from "fflate";
import type { AnkiPackage } from "@wengu/anki";
import type { ExportOptions } from "../types.js";
import { collectBlobRefs, type SyncRow } from "../sync.js";
import { sha256Hex } from "../media/store.js";
import type { Engine } from "./engine.js";
import { exportPackage } from "./exporter.js";
import { importPackage } from "./importer.js";
import { insertBundle, collectUnusedBundles } from "./visual.js";
import { LINK_INSERT, linkValues } from "./rows.js";

type VisualRow = {table:"visual_works"|"visual_bundles"|"visual_links";row:SyncRow};
type Progress = {table:"revlog";row:AnkiPackage["revlog"][number]}|{table:"review_events";row:SyncRow}|{table:"review_items";row:AnkiPackage["cards"][number]};

export async function exportNative(e:Engine,opts:ExportOptions){
  const scope=opts.scope??"backup", scheduled=opts.includeScheduling??scope==="backup";
  const pkg=await exportPackage(e,{...opts,includeScheduling:scheduled},false);
  const {notes,cards,revlog,decks,notetypes,deckConfigs,collection,tags,format}=pkg;
  const guids=new Map(notes.map(n=>[n.id,n.guid]));
  const logs=new Set(revlog.map(r=>r.id));
  const links=e.db.all<SyncRow>("SELECT * FROM visual_links").filter(r=>guids.has(Number(r.kp_id)));
  const workIds=new Set(links.map(l=>l.work_id));
  const whole=scope==="backup" && opts.deckId===undefined;
  const works=e.db.all<SyncRow>("SELECT * FROM visual_works").filter(w=>whole||workIds.has(w.id));
  const bundles=new Set([...works.map(w=>w.head_bundle_id),...links.map(l=>l.pinned_bundle_id)]);
  bundles.delete(null);
  const visuals:VisualRow[]=[];
  for(const row of e.db.all<SyncRow>("SELECT * FROM visual_bundles"))if(bundles.has(row.id))visuals.push({table:"visual_bundles",row});
  const exportedWorks = new Set(works.map(w=>w.id));
  if (visuals.length!==bundles.size || [...workIds].some(id=>!exportedWorks.has(id)))
    throw Error("缺少互动作品数据，请同步完整资料库后重试或在原设备上导出。");
  for(const row of works)visuals.push({table:"visual_works",row});
  for(const {kp_id,slot,...row} of links)visuals.push({table:"visual_links",row:{...row,kp_guid:guids.get(Number(kp_id))!}});
  const media=pkg.media.map(m=>e.db.get<SyncRow>("SELECT name,hash,size,sha1 FROM media WHERE name=?",[m.name])!);
  const refs=new Map<string,number>();
  for(const {table,row} of visuals)for(const [h,n] of collectBlobRefs(table,row))refs.set(h,n);
  for(const m of media)refs.set(String(m.hash),Number(m.size));
  const parts:Blob[]=[];
  const zip=new Zip((err,data)=>{if(err)throw err;parts.push(new Blob([data as Uint8Array<ArrayBuffer>]))});
  function entry(name:string){
    const f=new ZipPassThrough(name);
    zip.add(f);
    return f;
  }
  const manifest={formatVersion:1,scope,crtSecs:collection.crt,rolloverHour:e.rolloverHour(),exportedAt:e.clock.now(),
    counts:{notes:notes.length,cards:cards.length,visuals:links.length,blobs:refs.size},collection,format,tags};
  entry("manifest.json").push(strToU8(JSON.stringify(manifest)),true);
  function rows(name:string,items:Iterable<unknown>){
    const f=entry("data/"+name+".ndjson");
    let chunk="";
    for(const item of items){
      chunk+=JSON.stringify(item)+"\n";
      if(chunk.length>65536){f.push(strToU8(chunk));chunk=""}
    }
    f.push(strToU8(chunk),true);
  }
  rows("decks",decks);rows("presets",deckConfigs);rows("note_types",notetypes);
  rows("notes",notes);rows("visuals",visuals);rows("media",media);
  // Keep card identities, deck and ordinal even for an unscheduled share.
  rows("cards",cards.map(({id,noteId,deckId,ord,mtime,usn},i)=>({id,noteId,deckId,ord,mtime,usn,position:i+1})));
  if(scheduled)rows("progress",[
    ...cards.map(row=>({table:"review_items",row})),
    ...revlog.map(row=>({table:"revlog",row})),
    ...e.db.all<SyncRow>("SELECT * FROM review_events").filter(r=>logs.has(Number(r.revlog_id))).map(row=>({table:"review_events",row})),
  ]);
  for(const [hash,size] of refs){
    const blob=await e.media.get(hash);
    if(!blob||blob.size!==size){
      e.db.run("UPDATE blob_cache SET state='missing' WHERE hash=?",[hash]);
      throw Error("缺少附件 "+hash+"，请联网同步并等待素材下载完成，再重新导出。若仍缺失，请在原设备上导出。");
    }
    const f=entry("blobs/"+hash);
    for(let i=0;i<size;i+=262144)f.push(new Uint8Array(await blob.slice(i,i+262144).arrayBuffer()));
    f.push(new Uint8Array(),true);
  }
  zip.end();
  return new Blob(parts,{type:"application/zip"});
}

async function unpack(input:Blob|Uint8Array){
  const files=new Map<string,Blob>();
  const seen=new Set<string>();
  const unzip=new Unzip(f=>{
    if(!/^(manifest\.json|data\/(decks|presets|note_types|cards|notes|visuals|media|progress)\.ndjson|blobs\/[a-f0-9]{64})$/.test(f.name)||seen.has(f.name))throw Error("Invalid archive path");
    seen.add(f.name);
    let size=0;
    const parts:Blob[]=[];
    f.ondata=(err,data,final)=>{
      if(err)throw err;
      if((size+=data.length)>512*1024*1024)throw Error("Archive entry too large");
      parts.push(new Blob([data as Uint8Array<ArrayBuffer>]));
      if(final)files.set(f.name,new Blob(parts));
    };
    f.start();
  });
  unzip.register(UnzipInflate);
  const blob=input instanceof Uint8Array?new Blob([input as Uint8Array<ArrayBuffer>]):input;
  for(let i=0;i<blob.size;i+=65536)unzip.push(new Uint8Array(await blob.slice(i,i+65536).arrayBuffer()),i+65536>=blob.size);
  if(seen.size!==files.size||!files.has("manifest.json"))throw Error("Incomplete package");
  return files;
}
export async function importNative(e:Engine,input:Blob|Uint8Array){
  const started=Date.now(), files=await unpack(input);
  const manifest=JSON.parse(await files.get("manifest.json")!.text());
  if(manifest.formatVersion!==1||!["backup","share"].includes(manifest.scope)||!Number.isSafeInteger(manifest.crtSecs)
    ||!Number.isInteger(manifest.rolloverHour)||manifest.rolloverHour<0||manifest.rolloverHour>23)throw Error("Invalid Wengu manifest");
  async function read<T>(name:string):Promise<T[]>{
    const file=files.get("data/"+name+".ndjson");
    if(!file)throw Error("Missing "+name);
    return (await file.text()).split("\n").filter(Boolean).map(line=>JSON.parse(line));
  }
  const visuals=await read<VisualRow>("visuals"), media=await read<SyncRow>("media");
  const progress=files.has("data/progress.ndjson")?await read<Progress>("progress"):[];
  for(const [name,file] of files)if(name.startsWith("blobs/")){
    const data=new Uint8Array(await file.arrayBuffer()),hash=name.slice(6);
    if(await sha256Hex(data)!==hash)throw Error("Corrupt attachment");
    if(!await e.media.has(hash))await e.media.put(hash,data);
  }
  for(const {table,row} of [...visuals,...media.map(row=>({table:"media",row}))]){
    for(const [h,size] of collectBlobRefs(table,row))if(files.get("blobs/"+h)?.size!==size)throw Error("Missing attachment");
  }
  const pkg:AnkiPackage={
    format:manifest.format,collection:{...manifest.collection,crt:manifest.crtSecs,config:{...manifest.collection.config,rollover:manifest.rolloverHour}},
    notes:await read("notes"),notetypes:await read("note_types"),decks:await read("decks"),deckConfigs:await read("presets"),
    tags:manifest.tags,media:[],warnings:[],cards:[],revlog:[],
  };
  for(const m of media)pkg.media.push({name:String(m.name),sha1:m.sha1 as string|null,data:new Uint8Array(await files.get("blobs/"+m.hash)!.arrayBuffer())});
  const events=new Map<number,SyncRow>();
  for(const p of progress){
    if(p.table==="review_items")pkg.cards.push(p.row);
    else if(p.table==="revlog")pkg.revlog.push(p.row);
    else if(p.table==="review_events")events.set(Number(p.row.revlog_id),p.row);
  }
  if(!pkg.cards.length)for(const r of await read<Pick<AnkiPackage["cards"][number],"id"|"noteId"|"deckId"|"ord"|"mtime"|"usn">&{position:number}>("cards"))
    pkg.cards.push({...r,type:0,queue:0,due:r.position,interval:0,easeFactor:0,reps:0,lapses:0,left:0,originalDue:0,originalDeckId:0,flags:0,data:parseCardData("",[],r.id),rawData:""});
  if(pkg.notes.length!==manifest.counts.notes||pkg.cards.length!==manifest.counts.cards)throw Error("Incomplete Wengu package");
  const db=e.db;
  const notes=new Map(pkg.notes.map(n=>[n.id,n.guid]));
  const added = new Set(pkg.notes.filter(n=>!db.value("SELECT 1 FROM knowledge_points WHERE guid=?", [n.guid])).map(n=>n.guid));
  const linked = new Set(visuals.filter(v=>v.table==="visual_links").map(v=>v.row.work_id));
  const needed = new Set(visuals.filter(v=>v.table==="visual_links" && added.has(String(v.row.kp_guid))).map(v=>v.row.work_id));
  pkg.notes = pkg.notes.filter(n=>added.has(n.guid));
  pkg.cards = pkg.cards.filter(c=>added.has(notes.get(c.noteId)!));
  const cardIds = new Set(pkg.cards.map(c=>c.id));
  pkg.revlog = pkg.revlog.filter(r=>cardIds.has(r.cardId));
  const importedEvents: SyncRow[] = [];
  const used=new Set<number>();
  for(const log of pkg.revlog){
    const old=log.id;
    while(used.has(log.id)||db.value("SELECT 1 FROM revlog WHERE id=?",[log.id]))log.id++;
    used.add(log.id);
    const event=events.get(old);
    if(event)importedEvents.push({...event,revlog_id:log.id});
  }
  try{
    const result=await importPackage(e,pkg,{},()=>{
      const mapped=new Map<string,string>();
      for(const {table,row:r} of visuals)if(table==="visual_bundles"){
        insertBundle(db,r);
        for(const [h,n] of collectBlobRefs(table,r))db.run("INSERT OR REPLACE INTO blob_cache VALUES (?,?,'ready',?)",[h,n,started]);
      }
      for(const {table,row:r} of visuals)if(table==="visual_works"){
        if (linked.has(r.id) && !needed.has(r.id)) continue;
        if(!db.value("SELECT 1 FROM visual_bundles WHERE id=?",[r.head_bundle_id!]))throw Error("Unknown bundle");
        const old=db.value("SELECT head_bundle_id FROM visual_works WHERE id=?",[r.id!]);
        const id=old&&old!==r.head_bundle_id?crypto.randomUUID():String(r.id);
        mapped.set(String(r.id),id);
        db.run("INSERT OR IGNORE INTO visual_works VALUES(?,?,?,?,?,?)",[id,r.title!,r.head_bundle_id!,r.props_hint!,r.created_at!,r.updated_at!]);
      }
      for(const {table,row:r} of visuals)if(table==="visual_links"){
        if (!added.has(String(r.kp_guid))) continue;
        const kp=Number(db.value("SELECT id FROM knowledge_points WHERE guid=?",[r.kp_guid!]));
        const work=mapped.get(String(r.work_id));
        if(!work||!kp||!db.value("SELECT 1 FROM review_items WHERE kp_id=? AND ord=?",[kp,r.ord!]))throw Error("Invalid card link");
        for (const [h,n] of collectBlobRefs(table,r)) db.run("INSERT OR REPLACE INTO blob_cache VALUES (?,?,'ready',?)",[h,n,started]);
        db.run(LINK_INSERT.replace("INSERT","INSERT OR IGNORE"),linkValues({...r,work_id:work,kp_id:kp,slot:kp+":"+r.ord}));
      }
      collectUnusedBundles(db);
      for(const r of importedEvents)db.run("INSERT INTO review_events VALUES(?,?,?,?,?,?,?,?,?)",
        [r.revlog_id!,r.bundle_id!,mapped.get(String(r.work_id))??r.work_id!,r.seed!,r.outcome!,r.score_bps!,r.auto_rated!,r.detail!,r.response!]);
    });
    result.durationMs=Date.now()-started;
    return result;
  }catch(err){e.reload();throw err}
}
