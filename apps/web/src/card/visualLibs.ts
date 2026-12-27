import {versions,type LibraryBundle,type LibraryId} from "@wengu/runtime";
import type {VisualWork,WenguClient} from "@wengu/core";
const cache=new Map<string,Promise<LibraryBundle>>();
export function visualDelivery(){
  const cached=!!navigator.serviceWorker?.controller && import.meta.env.PROD;
  return {cached,url:new URL((cached?"offline-":"")+"visual-frame.html",document.baseURI).href};
}
export async function loadVisualLibraries(ids:readonly string[]){
  return Promise.all([...new Set(ids.map(name=>{
    const [id,version]=name.split("@");
    if(!id||!Object.hasOwn(versions,id)||version&&version!==versions[id as LibraryId])throw Error("Unknown library "+name);
    return id;
  }))].map(id=>{
    let value=cache.get(id);
    if(!value){
      value=fetch(new URL("visual-libs/"+id+".json",document.baseURI)).then(async r=>{
        if(!r.ok)throw Error("Unavailable library "+id);
        return await r.json() as LibraryBundle;
      }).catch(e=>{cache.delete(id);throw e});
      cache.set(id,value);
    }
    return value;
  }));
}
const preloads=new WeakMap<VisualWork,ReturnType<typeof read>>();
async function read(db:WenguClient,v:VisualWork){
  const [entry,libraries,assets]=await Promise.all([
    db.visualBlob(v.entryHash),loadVisualLibraries(v.libraries),
    Promise.all(Object.entries(v.assets).map(async ([key,a])=>{
      const blob=await db.visualBlob(a.hash,a.mime);
      if(!blob||blob.size!==a.size)throw Error("Missing asset");
      return [key,blob] as const;
    })),
  ]);
  if(!entry)throw Error("Missing HTML");
  return {html:await entry.text(),libraries,assets:Object.fromEntries(assets)};
}
let next:{key:string;data:ReturnType<typeof read>}|undefined;
export function preloadVisual(db:WenguClient,v:VisualWork){
  const data=read(db,v);
  next={key:v.bundleId,data};
  void data.catch(()=>{if(next?.data===data)next=undefined});
}
export function loadArtifact(db:WenguClient,v:VisualWork){
  const data=preloads.get(v)??(next?.key===v.bundleId?next.data:read(db,v));
  preloads.set(v,data);
  void data.catch(()=>preloads.delete(v));
  return data;
}
