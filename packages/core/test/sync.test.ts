import { expect, it } from "vitest";
import { openNodeEngine, ManualClock, type Engine } from "../src/node.js";
import { checkMedia, commitBodies, mediaHashes, type SyncBatch } from "../src/sync.js";
import { fixtureBytes } from "./helpers.js";

const initial = { space: crypto.randomUUID(), rev: 0, tip: "" };
const head = (b: SyncBatch) => ({ space: b.space, rev: b.base + 1, tip: b.id });
async function pair() {
  const clock = new ManualClock(Date.UTC(2026, 11, 1, 13));
  const a = await openNodeEngine({ clock }), b = await openNodeEngine({ clock });
  const deckId = a.createDeck("Daily"), noteTypeId = a.createStockNoteType("basic");
  const note = a.addKnowledgePoint({ deckId, noteTypeId, fields: ["front", "back"], tags: ["old"] });
  a.study(); // initialize daily rollover before capturing the baseline
  a.syncStart(initial);
  const seed = a.syncPrepare()!;
  b.syncStart(head(seed));
  await a.syncApply(seed);
  await b.syncApply(seed);
  clock.advance(5000);
  return { a, b, seed, clock, id: note.id, itemId: note.itemIds[0]!, deckId, noteTypeId };
}

async function send(a: Engine, b: Engine) {
  const batch = a.syncPrepare()!;
  expect(batch).toBeTruthy();
  await b.syncApply(batch);
  await a.syncApply(batch);
  return batch;
}

it("restarts with the same pending UUID and keeps edits made while the ACK was lost", async () => {
  const { a, b, id } = await pair();
  a.updateKnowledgePoint({ id, fields: ["x", "back"] });
  const pending = a.syncPrepare()!;
  await b.syncApply(pending);
  a.updateKnowledgePoint({ id, fields: ["y", "back"] });
  const c = await openNodeEngine({ bytes: a.db.exportBytes() });
  expect(c.syncPrepare()).toEqual(pending);
  expect(await c.syncApply(pending)).toBe(false);
  expect(await c.syncApply(pending)).toBe(false);
  await send(c, b);
  expect(b.getKnowledgePoint(id)?.fields).toEqual(["y", "back"]);
  expect(c.syncPrepare()).toBeNull();
  expect(b.syncPrepare()).toBeNull();
});

it("merges independent fields and tags, reindexes search; same-field ties use commit order", async () => {
  const { a, b, id } = await pair();
  a.updateKnowledgePoint({ id, fields: ["First", "back"], tags: ["bio"] });
  b.updateKnowledgePoint({ id, fields: ["front", "Second"] });
  b.syncPrepare(); // lost the CAS race
  await send(a, b);
  await send(b, a);
  expect(a.getKnowledgePoint(id)?.fields).toEqual(["First", "Second"]);
  expect(a.search({ text: "first second", tags: ["bio"] }).total).toBe(1);
  expect(b.search({ tags: ["old"] }).total).toBe(0);
  a.updateKnowledgePoint({ id, fields: ["A", "Second"] });
  b.updateKnowledgePoint({ id, fields: ["B", "Second"] });
  await send(a, b);
  await send(b, a);
  expect(a.getKnowledgePoint(id)?.fields[0]).toBe("B");
  expect(await a.exportAnki()).toEqual(await b.exportAnki());
});

it("keeps both same-millisecond offline reviews and one complete schedule, even with identical answers", async () => {
  const { a, b, itemId, deckId } = await pair();
  for (const e of [a,b]) e.answer({ itemId, rating: 3, takenMs: 3200 });
  const first = await send(a, b);
  expect(first.changes.map(c => c[0])).toEqual(["decks","review_items","revlog"]);
  await send(b, a);
  for (const e of [a,b]) {
    expect(e.info().counts.reviewLog).toBe(2);
    expect(e.getItemRow(itemId)?.reps).toBe(2);
    expect(e.decks.get(deckId)?.stats.millisecondsStudied).toBe(6400);
    expect(e.syncPrepare()).toBeNull();
  }
  expect(await a.exportAnki()).toEqual(await b.exportAnki());
});

it("propagates undo as a new tombstone, keeps deck limits, deletes notes and their indexes", async () => {
  const { a, b, itemId, id } = await pair();
  a.answer({ itemId, rating: 4, takenMs: 2000 });
  await send(a, b);
  expect(b.study().card).toBeNull();
  a.undo();
  const undo = await send(a, b);
  expect(undo.changes.find(c => c[0] === "revlog")?.[2]).toBeNull();
  expect(b.study().card?.item.id).toBe(itemId);
  expect(b.info().counts.reviewLog).toBe(0);
  b.deleteKnowledgePoints([id]);
  await send(b, a);
  expect(a.search({ tags: ["old"] }).total).toBe(0);
  expect(a.getKnowledgePoint(id)).toBeNull();
  expect(a.undo()).toBeNull();
});

it("rejects a different server, rollback, forks, out-of-order delivery and partial corrupt data", async () => {
  const { a, b, seed, id } = await pair();
  expect(() => a.syncStart(initial)).toThrow(/history/);
  expect(() => a.syncStart({ ...head(seed), space: crypto.randomUUID() })).toThrow(/history/);
  expect(() => a.syncStart({ ...head(seed), tip: crypto.randomUUID() })).toThrow(/history/);
  a.updateKnowledgePoint({ id, fields: ["changed", "back"] });
  const batch = a.syncPrepare()!;
  await expect(b.syncApply({ ...batch, base: 3 })).rejects.toThrow();
  await expect(b.syncApply({ ...batch, changes: [...batch.changes, ["undo_steps" as "tags","x",null]] })).rejects.toThrow();
  expect(b.getKnowledgePoint(id)?.fields[0]).toBe("front");
  expect(await b.syncApply(batch)).toBe(true);
  const c = await openNodeEngine();
  c.createDeck("mine");
  expect(() => c.syncStart(head(seed))).toThrow(/Both/);
});

it("transfers a real fixture including history and rejects missing and corrupt media before advancing", async () => {
  const a = await openNodeEngine(), b = await openNodeEngine();
  await a.importAnki(fixtureBytes("full-latest.apkg"));
  await a.putMedia("one.bin", new Uint8Array([1,2]));
  await a.putMedia("two.bin", new Uint8Array([1,2]));
  a.syncStart(initial);
  const batch = a.syncPrepare()!;
  b.syncStart(head(batch));
  await expect(b.syncApply(batch)).rejects.toThrow(/Missing media/);
  expect(mediaHashes(batch).length).toBeLessThan(a.info().counts.media);
  for (const h of mediaHashes(batch)) {
    await expect(b.syncBlob(h, new Uint8Array([9]))).rejects.toThrow(/Invalid/);
    await b.syncBlob(h, (await a.syncBlob(h))!);
  }
  await send(a,b);
  expect(await b.exportAnki()).toEqual(await a.exportAnki());
});

it("doesn't merge two competing first uploads, or a delete with an offline edit", async () => {
  const { a, b, id, seed } = await pair();
  const c = await openNodeEngine();
  c.createDeck("Second origin");
  c.syncStart(initial);
  const upload = c.syncPrepare();
  await expect(c.syncApply(seed)).rejects.toThrow(/Both/);
  expect(c.syncPrepare()).toEqual(upload);
  a.deleteKnowledgePoints([id]);
  b.updateKnowledgePoint({ id, fields: ["saved offline", "back"] });
  await expect(b.syncApply(a.syncPrepare()!)).rejects.toThrow(/conflict/);
  expect(b.getKnowledgePoint(id)?.fields[0]).toBe("saved offline");
  expect(b.syncPrepare()).toBeTruthy();
});

it("converges across three replicas with concurrent reviews of different cards", async () => {
  const { a, b, itemId, seed, deckId, noteTypeId } = await pair();
  const c = await openNodeEngine();
  c.syncStart(head(seed));
  await c.syncApply(seed);
  const second = a.addKnowledgePoint({deckId, noteTypeId, fields:["second","B"]});
  await c.syncApply(await send(a,b));
  a.answer({itemId, rating:2, takenMs:1700});
  b.answer({itemId:second.itemIds[0]!, rating:4, takenMs:700});
  await c.syncApply(await send(a,b));
  await c.syncApply(await send(b,a));
  expect(c.decks.get(deckId)?.stats.newStudied).toBe(2);
  expect(await a.exportAnki()).toEqual(await b.exportAnki());
  expect(await b.exportAnki()).toEqual(await c.exportAnki());
});

it("joins a library after picking a stock type without saving any cards", async () => {
  const { seed, noteTypeId } = await pair();
  const fresh = await openNodeEngine();
  fresh.createStockNoteType("basic");
  fresh.syncStart(initial);
  expect(fresh.syncPrepare()).toBeNull();
  fresh.syncStart(head(seed));
  await fresh.syncApply(seed);
  expect(fresh.listNoteTypes().map(t => t.id)).toEqual([noteTypeId]);
  expect(fresh.syncPrepare()).toBeNull();

  const other = await openNodeEngine();
  const cloze = other.createStockNoteType("cloze");
  other.syncStart(head(seed));
  await other.syncApply(seed);
  expect(other.syncPrepare()?.changes.map(([table, key]) => [table, key])).toEqual([["note_types", cloze]]);

  const custom = await openNodeEngine();
  custom.createStockNoteType("basic");
  custom.db.run("UPDATE note_types SET name='Custom'");
  expect(() => custom.syncStart(head(seed))).toThrow(/Both/);
});

it("resumes at a complete Unicode boundary and leaves self-hosted commits unchanged", async () => {
  const {seed} = await pair();
  const batch = {...seed, changes: [["tags", "x", {name: ""}]]} as SyncBatch;
  const row = batch.changes[0]![2]!;
  const offset = JSON.stringify(batch).indexOf('"name":"') + 8;
  row.name = "x".repeat((2 << 20) - offset - 1) + "🌎" + '文"\\'.repeat(800_000);
  const cloud = {...initial, mediaBytes: 0};
  const parts = [...commitBodies(batch, cloud)];
  expect(parts).toHaveLength(3);
  expect(parts.every(p => Buffer.byteLength(p) <= 8 << 20)).toBe(true);
  expect(parts.map(p => JSON.parse(p).data).join("")).toBe(JSON.stringify(batch));
  expect(JSON.parse(parts[1]!).data.startsWith("🌎")).toBe(true);
  expect([...commitBodies(batch, {...cloud, upload:{id:batch.id, next:1}})]).toEqual(parts.slice(1));
  expect([...commitBodies(batch, initial)]).toEqual([JSON.stringify(batch)]);
});

it("allows exactly 100 MB, deduplicates aliases and probes cloud copies before any upload", async () => {
  const {seed} = await pair();
  const files = [25,25,25,25,25].map((size,i) => ["media", String(i), {hash:String(i%4).repeat(64), size:size*1e6}]);
  const batch = {...seed, changes: files} as SyncBatch;
  expect(checkMedia(batch,{...initial,mediaBytes:0}).next()).toEqual({done:true,value:undefined});
  const probe = checkMedia(batch,{...initial,mediaBytes:25e6});
  expect(probe.next().done).toBe(false);
  probe.next(true);
  probe.next(false);
  probe.next(false);
  expect(probe.next(false)).toEqual({done:true,value:undefined});
  batch.changes.push(["media","large",{hash:"f".repeat(64),size:1}]);
  expect(checkMedia(batch,{...initial,mediaBytes:0}).next().value).toBe("mediaLimit");
  expect(checkMedia(batch,initial).next()).toEqual({done:true,value:undefined});
  const single: SyncBatch = {...seed, changes:[["media","x",{hash:"a".repeat(64),size:(32<<20)+1}]]};
  expect(checkMedia(single,{...initial,mediaBytes:0}).next().value).toBe("attachmentLarge");
});

it("keeps a rejected import local, sends existing reviews and later converges without duplicates", async () => {
  const {a,b,itemId,deckId,noteTypeId} = await pair();
  await a.putMedia("picture.png", new Uint8Array([1,2,3]));
  const added = a.addKnowledgePoint({ deckId, noteTypeId, fields: ['<img src="picture.png">', 'test'] });
  a.answer({itemId, rating:3, takenMs:1700});
  const batch = a.syncPrepare()!;
  expect(() => a.syncPrepare("not-the-batch")).toThrow();
  const reviews = a.syncPrepare(batch.id)!;
  expect(reviews.changes.map(([t])=>t)).toEqual(["decks","review_items","revlog"]);
  await b.syncApply(reviews);
  await a.syncApply(reviews);
  expect(b.info().counts.reviewLog).toBe(1);
  expect(b.getKnowledgePoint(added.id)).toBeFalsy();
  const deferred = a.syncPrepare()!;
  expect(a.syncPrepare(deferred.id)).toBeNull();
  for (const h of mediaHashes(deferred)) await b.syncBlob(h,(await a.syncBlob(h))!);
  await send(a,b);
  expect(b.getKnowledgePoint(added.id)).toBeTruthy();
  expect(b.info().counts.reviewLog).toBe(1);
  expect(a.syncPrepare()).toBeNull();
});

it("republishes an offline pin that raced a head replacement",async()=>{
  const {a,b,id}=await pair();
  const work=await a.saveVisualWork({title:"one",html:"First"});
  a.bindVisualCards(work.workId,[{kpId:id}]);
  await send(a,b);
  b.bindVisualCards(work.workId,[{kpId:id,pinnedBundleId:work.bundleId}]);
  await a.saveVisualWork({title:"two",workId:work.workId,html:"Second"});
  await send(a,b);
  expect(b.listVisualCards(id)[0]?.bundleId).toBe(work.bundleId);
  const changes=await send(b,a);
  expect(changes.changes.some(([t,k,r])=>t==="visual_bundles"&&k===work.bundleId&&r!==null)).toBe(true);
  expect(a.listVisualCards(id)[0]?.bundleId).toBe(work.bundleId);
});
