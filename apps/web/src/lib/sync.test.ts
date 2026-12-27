import {it,expect,vi,beforeEach} from "vitest";
import type {WenguClient} from "@wengu/core";
const request = vi.hoisted(()=>vi.fn());
vi.mock("./desktop.ts",()=>({host:{request}}));
vi.mock("./app.tsx",()=>({}));
vi.mock("./account.ts",()=>({hosted:true,profile:null,restoredKey:()=>"restored",startedKey:"started"}));
beforeEach(()=>{
  vi.resetModules();
  vi.stubGlobal("localStorage",{setItem:vi.fn()});
  request.mockReset();
});
const hash="c".repeat(64);
const config={server:"https://example.org",space:"a".repeat(32)};
const head={space:"a".repeat(32),rev:1,tip:"d".repeat(36),capabilities:["blobs-batch","visual-artifacts-v2"]};
function reply(status:number,data:unknown){
  return {status,bytes:new TextEncoder().encode(typeof data==="string"?data:JSON.stringify(data))};
}
it.each([404,405])("falls back to individual GET after batch %i",async code=>{
  const {synchronize}=await import("./sync.ts");
  request.mockResolvedValueOnce(reply(200,head)).mockResolvedValueOnce(reply(code,"")).mockResolvedValueOnce(reply(200,"data"));
  const syncBlob=vi.fn();
  const db={syncStart:()=>head,syncPrepare:()=>null,pendingVisualBlobs:()=>[{hash,size:4}],syncBlob,pruneBlobCache:vi.fn()};
  expect(await synchronize(db as unknown as WenguClient,vi.fn(),config)).toBe(true);
  await vi.waitFor(()=>expect(syncBlob).toHaveBeenCalledWith(hash,new TextEncoder().encode("data")));
  expect(request.mock.calls.map(([r])=>r.path)).toEqual(["head","blobs/batch","blobs/"+hash]);
});
it("retries only reviews on a live quota rejection and reports the block",async()=>{
  const {synchronize}=await import("./sync.ts");
  request.mockResolvedValueOnce(reply(200,head)).mockResolvedValueOnce(reply(200,""))
    .mockResolvedValueOnce(reply(507,"media_limit\n")).mockResolvedValueOnce(reply(201,""));
  const reviews={id:"retry",changes:[["revlog",1,{id:1}]]};
  const syncPrepare=vi.fn().mockReturnValueOnce({id:"first",changes:[["media","m",{hash,size:2}]]}).mockReturnValueOnce(reviews);
  const syncApply=vi.fn();
  const db={syncStart:()=>head,syncApply,syncPrepare};
  expect(await synchronize(db as unknown as WenguClient,vi.fn(),config)).toBe(false);
  expect(syncPrepare).toHaveBeenLastCalledWith("first");
  expect(syncApply).toHaveBeenCalledExactlyOnceWith(reviews);
});
