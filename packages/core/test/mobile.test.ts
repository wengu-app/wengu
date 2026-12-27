import { expect, it } from "vitest";
import { openNodeEngine, ManualClock } from "../src/node.js";
import { MobileCollection } from "../src/mobile/collection.js";
import { statements } from "../src/mobile/driver.js";
import type { Command } from "../src/mobile/collection.js";

async function setup(testing = false) {
  const clock = new ManualClock(Date.UTC(2026, 5, 11, 19, 59, 59), 480);
  const engine = await openNodeEngine({ clock });
  const mobile = new MobileCollection(engine);
  const call = (cmd: Command) => mobile.dispatch(cmd) as any;
  const home = call({ op: "open", testing });
  return { clock, engine, home, call };
}

it("runs schema scripts without breaking triggers, quotes or comments", () => {
  const sql = "-- comment;\nCREATE TRIGGER t AFTER INSERT ON a BEGIN SELECT 'x;'; SELECT 1; END; SELECT 2;";
  expect(statements(sql)).toHaveLength(2);
});

it("uses the engine's FSRS previews, learning steps, review log and undo", async () => {
  const { engine, call, clock } = await setup(true);
  clock.advance(1000);
  const session = call({ op: "start" });
  const first = engine.study().card!;
  expect(session.card.id).toBe(first.item.id);
  expect(session.labels.slice(0, 3)).toEqual(["1 分钟", "5.5 分钟", "10 分钟"]);
  for (const rating of [1, 2, 3, 4] as const) {
    const current = call({ op: "start" });
    const cmd = { op: "answer", token: current.token, rating, takenMs: 2100 } as const;
    call(cmd);
    const outcome = Object.values(first.schedule.outcomes).find(o => o.rating === rating)!;
    const row = engine.getItemRow(first.item.id)!;
    expect(JSON.parse(row.data).s).toBeCloseTo(outcome.memory.stability, 3);
    expect(call({ op: "stats" }).ratings[rating - 1]).toBe(1);
    expect(() => call(cmd)).toThrow();
    expect(call({ op: "undo" }).card.id).toBe(first.item.id);
    expect(engine.stats().today.reviews).toBe(0);
  }
});

it("persists edits, searches CJK, respects deck limits, moves, suspends and reopens", async () => {
  const { home, engine, call } = await setup();
  expect(home.total).toBe(0);
  const deckId = home.decks[0].id;
  const dest = call({ op: "create", name: "自建" }).createdId;
  expect(() => call({ op: "create", name: " 自建 " })).toThrow();
  const card = { id: 0, deckId, question: "水的化学式", answer: "H₂O", note: "<br>\n&", suspended: false };
  for (let i = 0; i < 21; i++) call({ op: "save", card });
  expect(call({ op: "home" }).counts.new).toBe(20);
  const first = call({ op: "browse", query: "水的化学" }).cards[0];
  expect(first.note).toBe(card.note);
  call({ op: "save", card: { ...first, deckId: dest, answer: "水分子", suspended: true } });
  expect(call({ op: "start", deckId: dest }).card).toBeNull();
  const restored = await openNodeEngine({ bytes: engine.db.exportBytes() });
  expect(restored.search({ deckId: dest, text: "水分子", state: "suspended" }).total).toBe(1);
  expect(restored.stats().totals.knowledgePoints).toBe(21);
});

it("validates remote heads without allowing replacement, rollback or a fork", async () => {
  const { call } = await setup();
  const previous = { space: "library", rev: 1, tip: "d14d7f88-a180-47fe-8ca7-4dff2636872d" };
  const check = (body: unknown) => call({ op: "head", body: JSON.stringify(body), previous });
  expect(check(previous)).toEqual(previous);
  expect(check({ ...previous, rev: 2 }).rev).toBe(2);
  for (const change of [{ space: "other" }, { rev: 0, tip: "" }, { tip: previous.tip.toUpperCase() },
    { rev: 1.5 }, { tip: "invalid" }, { rev: 0 }, { space: null }]) {
    expect(() => check({ ...previous, ...change })).toThrow();
  }
});

it("filters sibling cards, flags, buries, restores and deletes a whole note", async () => {
  const { call } = await setup();
  const card = { id: 0, deckId: 0, question: "水", answer: "water", typeId: -2, note: "", suspended: false, tags: "双语" };
  expect(call({ op: "save", card }).total).toBe(2);
  const page = call({ op: "browse", filter: { tags: ["双语"] } });
  expect(page.cards[0].items).toHaveLength(2);
  const first = call({ op: "start" });
  const flagged = call({ op: "review", action: "flag", token: first.token, flag: 3 });
  expect(flagged.flag).toBe(3);
  expect(call({ op: "browse", filter: { state: "flagged" } }).total).toBe(1);
  call({ op: "review", action: "bury", token: flagged.token });
  expect(call({ op: "browse", filter: { state: "buried" } }).total).toBe(1);
  expect(call({ op: "unbury", id: first.card.id }).counts.new).toBe(2);
  expect(call({ op: "delete", id: first.card.id }).total).toBe(0);
  expect(call({ op: "restore" }).total).toBe(2);
});

it("retries a lost acknowledgement, downloads media and exchanges grades across devices", async () => {
  const a = await setup(), b = await setup();
  const space = crypto.randomUUID();
  const batches: string[] = [];
  const media = new Map<string, string>();
  async function sync(device: typeof a, lose = false) {
    let step = await device.call({ op: "sync", space });
    while (step.request) {
      const { path, method, body } = step.request;
      let reply = "", status = 200;
      if (path === "head") reply = JSON.stringify({ space, rev: batches.length, tip: JSON.parse(batches.at(-1) ?? "{}").id ?? "" });
      else if (path === "commits") {
        batches.push(body);
        if (lose) return;
      } else if (path.startsWith("commits/")) reply = batches[Number(path.slice(8)) - 1]!;
      else if (method === "PUT") media.set(path, body);
      else if (method === "HEAD") status = media.has(path) ? 200 : 404;
      else reply = media.get(path)!;
      step = await device.call({ op: "resume", response: { status, body: reply } });
    }
    return step.head;
  }
  await a.call({ op: "media", name: "photo.png", body: "AP8Eggc=" });
  a.call({ op: "save", card: { id: 0, deckId: 0, question: '<img src="photo.png">', answer: "water",
    rich: true, note: "", suspended: false } });
  await sync(a, true);
  expect((await sync(a)).rev).toBe(1);
  await sync(b);
  const first = b.call({ op: "start" });
  expect((await b.call({ op: "render", id: first.card.id })).payload).toContain("AP8Eggc=");
  b.call({ op: "answer", rating: 4, token: first.token, takenMs: 3200 });
  await sync(b);
  await sync(a);
  expect(a.call({ op: "stats" }).today).toBe(1);
  expect(batches).toHaveLength(2);
});

it("previews a draft without seeding sync data and can move or pause just the reverse", async () => {
  const { call } = await setup();
  const card = { id: 0, deckId: 0, question: "A", answer: "B", note: "", typeId: -2, suspended: false };
  expect(call({ op: "draft", card }).count).toBe(2);
  expect(call({ op: "draft", card: { ...card, typeId: -3, question: "{{c1::A}} {{c2::B}}" } }).count).toBe(2);
  expect(call({ op: "home" }).types).toHaveLength(3);
  call({ op: "save", card });
  const items = call({ op: "browse" }).cards[0].items;
  const id = items[1].id;
  const deckId = call({ op: "create", name: "反向" }).createdId;
  call({ op: "item", action: "move", deckId, id });
  call({ op: "item", action: "suspend", id });
  expect(call({ op: "browse", filter: { state: "suspended" } }).cards[0].id).toBe(id);
  expect(call({ op: "start", deckId }).card).toBeNull();
  call({ op: "item", action: "resume", id });
  expect(call({ op: "start", deckId }).card.id).toBe(id);
});

it("reports an over-limit import before uploading any file and keeps it available offline", async () => {
  const a = await setup();
  const space = crypto.randomUUID();
  await a.call({op:"media", name:"image.png", body:"AP8Eggc="});
  a.call({op:"save", card:{id:0, deckId:0, question:"picture", answer:"water", rich:false, note:"", suspended:false}});
  await a.call({op:"sync",space});
  const probe = await a.call({op:"resume",response:{status:200,body:JSON.stringify({space,rev:0,tip:"",mediaBytes:100_000_000})}});
  expect(probe.request.method).toBe("HEAD");
  await expect(a.call({op:"resume",response:{status:404,body:""}})).rejects.toThrow("附件总量超过 100 MB，暂不支持同步");
  expect(a.engine.info().counts.reviewItems).toBe(1);
  expect(a.engine.syncPrepare()?.changes.some(c=>c[0]==="media")).toBe(true);
});

it("reports empty, answered, scoped and undone database rows using the library rollover",async()=>{
  const {call,engine}=await setup();
  engine.setMeta("config",{rollover:6});
  engine.reload();
  const empty=call({op:"stats"});
  expect(empty).toMatchObject({today:0,month:0,retention:"—",ratings:[0,0,0,0],rolloverHour:6});
  expect(empty.upcoming).toEqual(Array(31).fill(0));
  expect(empty.history.map((d:{reviews:number})=>d.reviews)).toEqual(Array(112).fill(0));
  const deckId=call({op:"create",name:"Scope"}).createdId;
  const other=call({op:"create",name:"Other"}).createdId;
  call({op:"save",card:{id:0,deckId,question:"Test",answer:"Answer",note:"",suspended:false}});
  const {token}=call({op:"start",deckId});
  call({op:"answer",rating:4,token,takenMs:500});
  expect(call({op:"stats",deckId})).toMatchObject({today:1,month:1,ratings:[0,0,0,1],retention:"—"});
  expect(call({op:"stats",deckId:other}).month).toBe(0);
  call({op:"undo"});
  expect(call({op:"stats"}).today).toBe(0);
});

it.each([200,404,405])("hydrates Artifact assets independently of study with batch status %i",async status=>{
  const a=await setup(),b=await setup();
  a.call({op:"save",card:{id:0,deckId:0,question:"Test",answer:"Answer",note:"",suspended:false}});
  const work=await a.engine.saveVisualWork({title:"Example",html:"<b>ok</b>",
    assets:{large:{data:new Uint8Array(524289),mime:"image/png"}}});
  a.engine.bindVisualCards(work.workId,[{kpId:a.engine.study().card!.knowledgePoint.id}]);
  const head={space:crypto.randomUUID(),rev:0,tip:""};
  a.engine.syncStart(head);
  const batch=a.engine.syncPrepare()!;
  b.engine.syncStart({...head,rev:1,tip:batch.id});
  await b.engine.syncApply(batch);
  const {token}=b.call({op:"start"});
  let step=await b.call({op:"hydrate",batch:true});
  expect(step.request.path).toBe("blobs/batch");
  const data=async (hash:string)=>Buffer.from((await a.engine.syncBlob(hash))!).toString("base64");
  step=await b.call({op:"resumeHydration",response:{status,body:JSON.stringify({[work.entryHash]:await data(work.entryHash)})}});
  if(status!==200) {
    expect(step.request.path).toBe("blobs/"+work.entryHash);
    step=await b.call({op:"resumeHydration",response:{status:200,body:await data(work.entryHash)}});
  }
  expect(step.request.path).toBe("blobs/"+work.assets.large!.hash);
  const done=await b.call({op:"resumeHydration",response:{status:200,body:await data(work.assets.large!.hash)}});
  expect(done.request).toBeUndefined();
  expect(b.engine.pendingVisualBlobs()).toEqual([]);
  b.call({op:"answer",token,rating:3,takenMs:600,interaction:{workId:work.workId,bundleId:work.bundleId,seed:"test",autoRate:true,outcome:"correct"}});
  expect(b.engine.db.value("SELECT auto_rated FROM review_events")).toBe(1);
  b.call({op:"undo"});
  expect(b.engine.db.value("SELECT count(*) FROM review_events")).toBe(0);
});
