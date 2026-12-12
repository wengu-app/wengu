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
