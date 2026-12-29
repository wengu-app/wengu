import type { DailyRetention, DailyReviewCount, RetentionSample, Stats } from "../types.js";
import type { Engine } from "./engine.js";

const RETENTION_DAYS = 30;

function sample(passed: number, failed: number): RetentionSample {
  return { passed, failed, rate: passed + failed ? passed / (passed + failed) : null };
}

export function computeStats(e: Engine, options: { deckId?: number; days?: number; historyDays?: number }): Stats {
  const t = e.timing();
  const days = Math.min(Math.max(1, Math.trunc(options.days ?? 30)), 3650);
  const historyDays = Math.min(Math.max(0, Math.trunc(options.historyDays ?? 168)), 3650);
  const sd = e.schedulerDays();
  const decks = options.deckId !== undefined ? e.subtree(options.deckId) : null;
  const deckList = decks ? decks.map((d) => Math.trunc(d)).join(",") || "NULL" : null;
  const itemFilter = deckList ? `AND deck_id IN (${deckList})` : "";
  const revFilter = deckList ? `AND card_id IN (SELECT id FROM review_items WHERE deck_id IN (${deckList}))` : "";

  const today = e.db.get<{ n: number; t: number | null; a: number; h: number; g: number; ez: number; fresh: number }>(
    `SELECT count(*) AS n, sum(taken) AS t, sum(ease = 1) AS a, sum(ease = 2) AS h, sum(ease = 3) AS g, sum(ease = 4) AS ez,
            count(DISTINCT CASE WHEN kind = 0 AND last_ivl = 0 THEN card_id END) AS fresh
     FROM revlog WHERE id >= ? AND ease > 0 ${revFilter}`,
    [t.dayStartMs],
  )!;

  const firstRetDay = t.today - (RETENTION_DAYS - 1);
  const since30Ms = sd.dayStart(firstRetDay);
  const since7Ms = sd.dayStart(t.today - 6);
  const retPassed = new Array<number>(RETENTION_DAYS).fill(0);
  const retFailed = new Array<number>(RETENTION_DAYS).fill(0);
  let p7 = 0, f7 = 0, p30 = 0, f30 = 0, pm = 0, fm = 0;
  for (const r of e.db.values(
    `SELECT id, ease, last_ivl FROM revlog WHERE id >= ? AND kind = 1 AND ease > 0 ${revFilter}`,
    [since30Ms],
  )) {
    const id = Number(r[0]);
    const passed = Number(r[1]) > 1;
    const mature = Number(r[2]) >= 21;
    if (passed) {
      p30++;
      if (id >= since7Ms) p7++;
      if (mature) pm++;
    } else {
      f30++;
      if (id >= since7Ms) f7++;
      if (mature) fm++;
    }
    const idx = sd.dayOf(id) - firstRetDay;
    if (idx >= 0 && idx < RETENTION_DAYS) {
      if (passed) retPassed[idx] = retPassed[idx]! + 1;
      else retFailed[idx] = retFailed[idx]! + 1;
    }
  }
  const retentionTrend: DailyRetention[] = [];
  for (let i = 0; i < RETENTION_DAYS; i++) {
    retentionTrend.push({ dayStartMs: sd.dayStart(firstRetDay + i), passed: retPassed[i]!, failed: retFailed[i]! });
  }

  const history: DailyReviewCount[] = [];
  const byHour = new Array<number>(24).fill(0);
  if (historyDays > 0) {
    const firstDay = t.today - (historyDays - 1);
    const sinceMs = sd.dayStart(firstDay);
    const counts = new Array<number>(historyDays).fill(0);
    for (const r of e.db.values(`SELECT id FROM revlog WHERE id >= ? AND ease > 0 ${revFilter}`, [sinceMs])) {
      const id = Number(r[0]);
      const idx = sd.dayOf(id) - firstDay;
      if (idx >= 0 && idx < historyDays) {
        counts[idx] = counts[idx]! + 1;
        const h = new Date(id).getHours();
        byHour[h] = byHour[h]! + 1;
      }
    }
    for (let i = 0; i < historyDays; i++) {
      history.push({ dayStartMs: sd.dayStart(firstDay + i), reviews: counts[i]! });
    }
  }

  const upcoming = new Array<number>(days).fill(0);
  for (const r of e.db.values(
    `SELECT due, count(*) FROM review_items WHERE queue IN (2, 3) AND due < ? ${itemFilter} GROUP BY due`,
    [t.today + days],
  )) {
    const i = Math.max(0, Number(r[0]) - t.today);
    upcoming[i] = upcoming[i]! + Number(r[1]);
  }
  upcoming[0] =
    upcoming[0]! + Number(e.db.value(`SELECT count(*) FROM review_items WHERE queue IN (1, 4) AND due < ? ${itemFilter}`, [Math.floor(t.nextDayAtMs / 1000)]) ?? 0);
  const overdue = Number(e.db.value(`SELECT count(*) FROM review_items WHERE queue IN (2, 3) AND due < ? ${itemFilter}`, [t.today]) ?? 0);

  // By queue only, so the count is answered from the (queue, due) / (deck_id, queue, due) indexes.
  const byQueue = new Map<number, number>();
  for (const r of e.db.values(`SELECT queue, count(*) FROM review_items WHERE 1 ${itemFilter} GROUP BY queue`)) byQueue.set(Number(r[0]), Number(r[1]));
  const q = (...queues: number[]) => queues.reduce((a, k) => a + (byQueue.get(k) ?? 0), 0);
  const totals = { n: q(0), l: q(1, 3, 4), r: q(2), s: q(-1), b: q(-2, -3) };

  const intervals: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const r of e.db.values(
    `SELECT CASE
              WHEN ivl < 7 THEN 0
              WHEN ivl < 21 THEN 1
              WHEN ivl < 60 THEN 2
              WHEN ivl < 180 THEN 3
              ELSE 4
            END AS b, count(*)
     FROM review_items WHERE queue = 2 ${itemFilter} GROUP BY b`,
  )) {
    const idx = Number(r[0]);
    if (idx >= 0 && idx < 5) intervals[idx] = Number(r[1]);
  }

  const kps = deckList
    ? Number(e.db.value(`SELECT count(DISTINCT kp_id) FROM review_items WHERE deck_id IN (${deckList})`) ?? 0)
    : Number(e.db.value("SELECT count(*) FROM knowledge_points") ?? 0);

  return {
    today: {
      reviews: Number(today.n ?? 0),
      newItems: Number(today.fresh ?? 0),
      byRating: [Number(today.a ?? 0), Number(today.h ?? 0), Number(today.g ?? 0), Number(today.ez ?? 0)],
      timeMs: Number(today.t ?? 0),
    },
    retention: {
      last7Days: sample(p7, f7),
      last30Days: sample(p30, f30),
      mature30Days: sample(pm, fm),
    },
    upcoming,
    history,
    byHour,
    retentionTrend,
    intervals,
    overdue,
    totals: {
      new: Number(totals.n ?? 0),
      learning: Number(totals.l ?? 0),
      review: Number(totals.r ?? 0),
      suspended: Number(totals.s ?? 0),
      buried: Number(totals.b ?? 0),
      knowledgePoints: kps,
    },
  };
}
