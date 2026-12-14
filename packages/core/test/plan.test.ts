import { expect, it } from "vitest";
import { ManualClock, openNodeEngine } from "../src/node.js";
import { MobileCollection } from "../src/mobile/collection.js";

const day = 86_400_000;
async function setup(count = 5) {
  const clock = new ManualClock(Date.UTC(2026, 9, 11, 3, 59));
  const e = await openNodeEngine({ clock });
  const deckId = e.createDeck("Languages");
  const noteTypeId = e.createStockNoteType("basic");
  e.addKnowledgePoints(Array.from({length: count}, (_, i) => ({deckId, noteTypeId, fields: [String(i), "text"]})));
  const node = () => e.deckTree().find(d => d.id === deckId)!;
  const rate = () => e.answer({itemId: e.study(deckId).card!.item.id, deckId, rating: 4, takenMs: 100});
  return { clock, e, deckId, node, rate, noteTypeId };
}

it("saves independent deck limits and retention, applies today's total and rolls at 4 am", async () => {
  const { clock, e, deckId, node, rate } = await setup();
  const other = e.createDeck("Math");
  rate();
  const plan = node().plan!;
  expect(plan.newStudied).toBe(1);
  e.saveDeckPlan(deckId, {...plan, newPerDay: 2, reviewsPerDay: 30, retentionPercent: 95, newToday: 3, reviewsToday: 40});
  expect(e.study(deckId).counts.new).toBe(2);
  expect(e.study(deckId).card!.schedule.desiredRetention).toBe(.95);
  expect(e.deckTree().find(d => d.id === other)!.plan).toMatchObject({newPerDay: 20, reviewsPerDay: 200, retentionPercent: 90});
  const restored = await openNodeEngine({clock, bytes: e.db.exportBytes()});
  expect(restored.deckTree()).toEqual(e.deckTree());
  const backup = await openNodeEngine({clock});
  await backup.importAnki(await e.exportApkg());
  expect(backup.deckTree().find(d => d.id === deckId)!.plan).toEqual(node().plan);
  rate();
  expect(rate().card).toBeNull();
  clock.advance(60000);
  expect(node().plan).toMatchObject({newToday: 2, reviewsToday: 30, newStudied: 0});
  expect(e.study().counts.new).toBe(2);
  expect(() => e.saveDeckPlan(deckId, plan)).toThrow(/day changed/);
});

it("distinguishes capped reviews from an empty queue, including after undo and an increase", async () => {
  const {clock, e, deckId, node, rate} = await setup(220);
  const plan = node().plan!;
  e.saveDeckPlan(deckId, {...plan, newToday: 220});
  for (let i = 0; i < 220; i++) rate();
  clock.advance(90 * day);
  expect(node().counts.review).toBe(200);
  expect(node().limitedReviews).toBe(20);
  for (let i = 0; i < 200; i++) rate();
  expect(e.study()).toMatchObject({card: null, limitedReviews: 20});
  expect(e.undo()!.state.counts.review).toBe(1);
  rate();
  e.saveDeckPlan(deckId, {...node().plan!, reviewsToday: 220});
  expect(e.study().counts.review).toBe(20);
  for (let i = 0; i < 20; i++) rate();
  expect(e.study()).toMatchObject({card: null, limitedReviews: 0});
});

it("respects parent and child limits without double counting or hiding learning steps", async () => {
  const {clock, e, deckId, node, noteTypeId} = await setup(0);
  const child = e.createDeck("Languages::Japanese");
  for (let i=0; i<4; i++) e.addKnowledgePoint({deckId: child, noteTypeId, fields: [String(i), "text"]});
  e.db.run("UPDATE review_items SET type=2, queue=2, due=0");
  e.saveDeckPlan(child, {...node().children[0]!.plan!, reviewsToday: 2});
  e.saveDeckPlan(deckId, {...node().plan!, reviewsToday: 1});
  expect(node().limitedReviews).toBe(3);
  expect(node().children[0]!.limitedReviews).toBe(2);
  e.db.run("UPDATE review_items SET type=1, queue=3, due=? WHERE id=(SELECT min(id) FROM review_items)",[e.timing().today]);
  e.saveDeckPlan(deckId, {...node().plan!, reviewsToday: 0});
  expect(e.study().counts.learning).toBe(1);
  expect(e.study().card).not.toBeNull();
  clock.advance(day);
  expect(node().limitedReviews).toBe(0);
});

it("validates the entire plan before writing and transfers it through sync", async () => {
  const {clock, e, deckId, node} = await setup();
  const plan = node().plan!;
  for (const bad of [{reviewsPerDay: 10000}, {newToday: -1}, {reviewsToday: 2.5}, {retentionPercent: 69}, {retentionPercent: 100}]) {
    expect(() => e.saveDeckPlan(deckId, {...plan,newPerDay: 12,...bad})).toThrow();
    expect(node().plan).toEqual(plan);
  }
  const b = await openNodeEngine({clock});
  e.syncStart({space: crypto.randomUUID(), rev: 0, tip: ""});
  const seed = e.syncPrepare()!;
  b.syncStart({space: seed.space, rev: 1, tip: seed.id});
  await e.syncApply(seed);
  await b.syncApply(seed);
  e.saveDeckPlan(deckId, {...plan, newPerDay: 3, newToday: 0, retentionPercent: 91});
  await b.syncApply(e.syncPrepare()!);
  expect(b.deckTree()).toEqual(e.deckTree());
  expect(b.study().card).toBeNull();
});

it("uses the same queue in native apps, with review-only expiring after rollover", async () => {
  const {e, deckId, node, clock, rate} = await setup();
  rate();
  clock.advance(90 * day);
  const mobile = new MobileCollection(e);
  const plan = {...node().plan!, newToday: 0, reviewsToday: 0};
  expect(mobile.dispatch({op:"plan",deckId,plan})).toMatchObject({counts:{total:0},limitedReviews:1});
  expect(mobile.dispatch({op:"start",deckId})).toMatchObject({card:null,limitedReviews:1});
  expect(mobile.dispatch({op:"plan",deckId,plan:{...plan,reviewsToday:1}})).toMatchObject({counts:{new:0,review:1}});
  clock.advance(day);
  expect(mobile.dispatch({op:"home"})).toMatchObject({counts:{new:4,review:1}});
});
