import { useEffect, useMemo, useState } from "react";
import type { DeckNode, Id, Stats as StatsData } from "@wengu/core";

import { useApp } from "../lib/app.tsx";
import { formatDuration, formatNumber, formatPercent } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { PageHead } from "../ui/PageHead.tsx";
import { deckOptions, Select } from "../ui/Select.tsx";
import { dueOf, visibleRoots } from "./Decks.tsx";
import { flattenDecks } from "./Editor.tsx";
import { FORECAST_MONTH_DAYS, ForecastCard, HISTORY_DAYS, HistoryCard, StudyHoursCard, type TodayQueue } from "./ReviewCharts.tsx";
import { CollectionCard, IntervalCard, RetentionCard } from "./StatsVisuals.tsx";

const RATINGS: { key: MessageKey; cls: string }[] = [
  { key: "review.again", cls: "again" },
  { key: "review.hard", cls: "hard" },
  { key: "review.good", cls: "good" },
  { key: "review.easy", cls: "easy" },
];

function TodayCard({ stats, queue }: { stats: StatsData; queue: TodayQueue }) {
  const t = useT();
  const lang = useLang();
  const n = (v: number) => formatNumber(v, lang);
  const { reviews, newItems, timeMs, byRating } = stats.today;
  const answers = byRating.reduce((a, b) => a + b, 0);
  const empty = reviews === 0 && newItems === 0;
  const todayMs = stats.history.at(-1)?.dayStartMs ?? Date.now();
  const when = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", weekday: "short" })
    .formatToParts(todayMs)
    .map((p) => (lang === "zh" && p.type === "weekday" ? ` ${p.value}` : p.value))
    .join("");

  return (
    <section className="stat-card card-today" aria-label={t("stats.today")}>
      <header className="stat-card-head">
        <h2>{t("stats.today")}</h2>
        <span className="stat-card-meta">{when}</span>
      </header>

      {empty ? (
        <div className="today-empty-wrap">
          <p className="stats-empty" data-testid="stats-today-empty">{t("home.noReviewsToday")}</p>
          {queue.due > 0 && (
            <p className="today-empty-sub">
              {t("stats.toStudyToday")} · <strong>{t("home.cardCount", { n: n(queue.due) })}</strong>
            </p>
          )}
        </div>
      ) : (
        <>
          <dl className="today-metrics">
            <div>
              <dt>{t("stats.reviews")}</dt>
              <dd data-testid="stats-today-reviews">{n(reviews)}</dd>
            </div>
            <div data-zero={newItems === 0}>
              <dt>{t("stats.newCards")}</dt>
              <dd>{n(newItems)}</dd>
            </div>
            <div>
              <dt>{t("stats.time")}</dt>
              <dd className="today-time">
                {formatDuration(timeMs, t).split(/(\d+)/).map((part, i) => {
                  const text = part.trim();
                  if (!text) return null;
                  return i % 2 ? text : <small key={i}>{text}</small>;
                })}
              </dd>
            </div>
          </dl>

          {answers > 0 && (
            <div className="today-answers">
              <h3>{t("stats.answers")}</h3>
              <div className="answer-bar" aria-hidden="true">
                {byRating.map((v, i) => (v ? <span key={i} className={`seg seg-${RATINGS[i]!.cls}`} style={{ flexGrow: v }} /> : null))}
              </div>
              <ul className="rating-grid">
                {byRating.map((v, i) => (
                  <li key={i} data-zero={v === 0}>
                    <span className="rating-head">
                      <span className={`rating-dot seg-${RATINGS[i]!.cls}`} />
                      <span>{t(RATINGS[i]!.key)}</span>
                    </span>
                    <strong className="rating-count">{n(v)}</strong>
                    <span className="rating-pct">{formatPercent(v / answers, lang)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function Stats() {
  const { db, version } = useApp();
  const t = useT();
  const [tree, setTree] = useState<DeckNode[] | null>(null);
  const [deckId, setDeckId] = useState<Id | null>(null);
  const [stats, setStats] = useState<StatsData | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    db.deckTree().then(setTree, () => setTree([]));
  }, [db, version]);
  const decks = useMemo(() => flattenDecks(tree ?? []), [tree]);
  // The same "today" as the home page and the deck page: the scope's queue after daily limits.
  const queue = useMemo<TodayQueue | null>(() => {
    if (!tree) return null;
    const scope = deckId === null ? visibleRoots(tree) : decks.filter((d) => d.id === deckId);
    return { due: scope.reduce((n, d) => n + dueOf(d), 0), limited: scope.reduce((n, d) => n + d.limitedReviews, 0) };
  }, [tree, decks, deckId]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setStats(null);
    void db.stats({ ...(deckId !== null && { deckId }), days: FORECAST_MONTH_DAYS + 1, historyDays: HISTORY_DAYS }).then(
      data => { if (active) setStats(data); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [db, deckId, version, retry]);

  return (
    <div className="page page-stats" data-testid="stats">
      <PageHead
        title={t("stats.title")}
        actions={
          <Select label={t("stats.scope")} value={deckId ?? 0}
            options={[{ value: 0, label: t("browse.anyDeck") }, ...deckOptions(decks)]}
            onChange={(v) => setDeckId(v || null)} />
        }
      />
      {failed && (
        <div className="overview-error" role="alert">
          {t("home.historyError")}
          <button type="button" className="btn btn-ghost" onClick={() => setRetry(n => n + 1)}>{t("common.retry")}</button>
        </div>
      )}
      {stats && queue && (
        <div className="stats-bento">
          <div className="stats-row-hero">
            <TodayCard stats={stats} queue={queue} />
            <RetentionCard stats={stats} />
          </div>
          <ForecastCard stats={stats} queue={queue} />
          <div className="stats-row-rhythm">
            <HistoryCard history={stats.history} newItems={stats.today.newItems} />
            <StudyHoursCard byHour={stats.byHour} />
          </div>
          <div className="stats-row-bottom">
            <CollectionCard stats={stats} />
            <IntervalCard stats={stats} />
          </div>
        </div>
      )}
    </div>
  );
}
