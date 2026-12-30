import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { DailyReviewCount, Stats } from "@wengu/core";

import { formatNumber } from "../lib/format.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { forecast, reviewDate } from "../lib/reviewDays.ts";

export const FORECAST_DAYS = 7;
export const FORECAST_MONTH_DAYS = 30;
const WEEKS = 13;
export const HISTORY_DAYS = WEEKS * 7;

type ForecastRange = 7 | 30;

// One keyboard stop per plot. Include the gutters in the hit area for small touch screens. Cells outside
// [first, last] (padding around the data) cannot be selected.
function usePlot(columns: number, rows: number, initial = columns === 1 ? 0 : columns * rows - 1, first = 0, last = columns * rows - 1) {
  const [selected, select] = useState<number | null>(null);
  const step = columns === 1 ? 1 : rows;
  const cursor = selected ?? initial;
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / rect.width * columns);
    const y = Math.floor((e.clientY - rect.top) / rect.height * rows);
    const cell = x * rows + y;
    if (x >= 0 && x < columns && y >= 0 && y < rows && cell >= first && cell <= last) select(cell);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = {
      Home: first, End: last, ArrowLeft: cursor - step, ArrowRight: cursor + step,
      ArrowUp: cursor - 1, ArrowDown: cursor + 1,
    };
    if (e.key === " ") e.preventDefault(); // Keep the global study shortcut out of the plot.
    if (!Object.hasOwn(keys, e.key)) return;
    e.preventDefault();
    select(Math.min(last, Math.max(first, keys[e.key]!)));
  }
  return {
    selected, cursor,
    props: {
      role: "slider", tabIndex: 0, "aria-valuemin": first, "aria-valuemax": last, "aria-valuenow": cursor,
      onKeyDown, onPointerDown: point,
      onPointerMove: point,
      onPointerLeave(e: PointerEvent<HTMLDivElement>) {
        if (e.pointerType === "mouse" && !e.currentTarget.matches(":focus-visible")) select(null);
      },
      onFocus: () => select(current => current ?? cursor), onBlur: () => select(null),
    },
  };
}

function ForecastCols({ counts, dates, avg, avgLabel }: { counts: number[]; dates: Date[]; avg: number; avgLabel: string }) {
  const t = useT();
  const lang = useLang();
  const isWeek = counts.length <= FORECAST_DAYS;
  const plot = usePlot(counts.length, 1, 0);
  const max = Math.max(...counts);
  const peak = counts.indexOf(max);
  const singlePeak = peak === counts.lastIndexOf(max);
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: "short" });
  const shortDate = new Intl.DateTimeFormat(lang, { month: "numeric", day: "numeric" });
  const describe = (i: number) => t("home.forecastDay", {
    date: date.format(dates[i]!), n: formatNumber(counts[i]!, lang),
  });
  const active = plot.selected ?? (singlePeak ? peak : null);
  const monthTicks = [0, 6, 13, 20, 27];
  const avgPct = max > 0 ? Math.min(94, Math.max(6, (avg / max) * 100)) : 0;

  return (
    <div className={`forecast-chart${isWeek ? " is-week" : " is-month"}`}>
      <div
        className="forecast-cols"
        style={{ gridTemplateColumns: `repeat(${counts.length}, minmax(0, 1fr))` }}
        {...plot.props}
        aria-orientation="horizontal"
        aria-label={t("home.forecastSub")}
        aria-valuetext={describe(plot.cursor)}
      >
        {avg > 0 && (
          <div className="forecast-avg-line" style={{ "--avg-pct": `${avgPct}` } as CSSProperties} aria-hidden="true">
            <span>{t("stats.avgLine", { n: avgLabel })}</span>
          </div>
        )}
        {counts.map((n, i) => {
          const selected = active === i;
          const hoveredMonth = !isWeek && plot.selected === i;
          return (
            <div className={`forecast-col${selected ? " is-selected" : ""}${n === 0 ? " is-empty" : ""}`} key={i} aria-hidden="true">
              <span className={`forecast-col-val${hoveredMonth ? " is-tip" : ""}`}>
                {hoveredMonth
                  ? `${shortDate.format(dates[i]!)} · ${formatNumber(n, lang)}`
                  : isWeek || selected ? formatNumber(n, lang) : ""}
              </span>
              <span className="forecast-col-bar">
                <i style={{ height: n ? `max(4px, ${100 * n / max}%)` : undefined }} />
              </span>
            </div>
          );
        })}
      </div>
      {isWeek ? (
        <div className="forecast-week-axis" aria-hidden="true">
          {dates.map((d, i) => (
            <span key={i} className={active === i ? "is-selected" : undefined}>
              <span>{i === 0 ? t("home.tomorrow") : weekday.format(d)}</span>
              <time>{shortDate.format(d)}</time>
            </span>
          ))}
        </div>
      ) : (
        <div className="forecast-axis" aria-hidden="true">
          {monthTicks.map((i) => (
            <span
              key={i}
              className={i === 0 ? "is-start" : undefined}
              style={{ left: i === 0 ? "0%" : `${((i + 0.5) / counts.length) * 100}%` }}
            >
              <span>{i === 0 ? t("home.tomorrow") : `+${i + 1}`}</span>
              <time>{shortDate.format(dates[i]!)}</time>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Today's queue as the home page counts it: new, learning and review cards within the daily limits. */
export interface TodayQueue { due: number; limited: number }

export function ForecastCard({ stats, queue }: { stats: Stats; queue: TodayQueue }) {
  const t = useT();
  const lang = useLang();
  const [range, setRange] = useState<ForecastRange>(FORECAST_DAYS);
  const today = stats.history.at(-1)!.dayStartMs;
  const { counts, total } = forecast(stats.upcoming, range);
  const dates = counts.map((_, i) => reviewDate(today, i + 1));
  const avg = total / range;
  const average = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(avg);
  const n = (v: number) => formatNumber(v, lang);

  return (
    <section className="stat-card card-forecast" aria-label={t("home.forecast")}>
      <header className="stat-card-head">
        <h2>{t("home.forecast")}</h2>
        <div className="seg" role="group" aria-label={t("stats.forecastRange")}>
          {([FORECAST_DAYS, FORECAST_MONTH_DAYS] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              className={range === r ? "is-on" : ""}
              onClick={() => setRange(r)}
            >
              {t(r === FORECAST_DAYS ? "stats.next7" : "stats.next30")}
            </button>
          ))}
        </div>
      </header>
      <div className="forecast-strip">
        <div className="forecast-stat">
          <span className="forecast-stat-label">{t("stats.toStudyToday")}</span>
          <span className="forecast-stat-val">
            <strong data-testid="forecast-today">{t("home.cardCount", { n: n(queue.due) })}</strong>
            {stats.overdue > 0 && (
              <em className="kpi-warn" data-testid="forecast-overdue">
                {t("stats.includingOverdue", { n: n(stats.overdue) })}
              </em>
            )}
            {queue.limited > 0 && (
              <em className="kpi-warn" data-testid="forecast-limited">{t("stats.overLimit", { n: n(queue.limited) })}</em>
            )}
          </span>
        </div>
        <div className="forecast-stat">
          <span className="forecast-stat-label">{t(range === FORECAST_DAYS ? "stats.next7" : "stats.next30")}</span>
          <span className="forecast-stat-val">
            <strong data-testid="forecast-total">{t("home.cardCount", { n: n(total) })}</strong>
          </span>
        </div>
        <div className="forecast-stat">
          <span className="forecast-stat-label">{t("stats.dailyAvg")}</span>
          <span className="forecast-stat-val">
            <strong data-testid="forecast-avg">{t("home.cardCount", { n: average })}</strong>
          </span>
        </div>
      </div>
      <div className="forecast-body" key={`${today}-${range}`}>
        {total ? (
          <ForecastCols counts={counts} dates={dates} avg={avg} avgLabel={average} />
        ) : (
          <p className="plot-empty">{t(range === FORECAST_DAYS ? "home.noForecast" : "stats.noForecast30")}</p>
        )}
      </div>
    </section>
  );
}

function computeStreak(history: DailyReviewCount[]) {
  if (!history.length) return 0;
  let i = history.length - 1;
  // Allow an unfinished today while yesterday was active so the streak doesn't look broken before studying.
  if (history[i]!.reviews === 0 && i > 0 && history[i - 1]!.reviews > 0) i--;
  let streak = 0;
  while (i >= 0 && history[i]!.reviews > 0) {
    streak++;
    i--;
  }
  return streak;
}

/** A Monday, for weekday names (local time). */
const MONDAY = new Date(2024, 0, 1);

export function HistoryCard({ history, newItems }: { history: DailyReviewCount[]; newItems: number }) {
  const t = useT();
  const lang = useLang();
  // Rows are Monday to Sunday and columns calendar weeks, so a weekday keeps its row from one day to the next. The
  // first week starts with padding before the window's first day, the last ends with the rest of this week.
  const offset = (new Date(history[0]!.dayStartMs).getDay() + 6) % 7;
  const weeks = Math.ceil((offset + history.length) / 7);
  const todayCell = offset + history.length - 1;
  const plot = usePlot(weeks, 7, todayCell, offset, todayCell);
  const counts = history.map(day => day.reviews);
  const active = counts.filter(n => n > 0).length;
  const total = counts.reduce((sum, n) => sum + n, 0);
  const streak = computeStreak(history);
  // Square-root scaling keeps lighter study days visible alongside very busy days.
  const max = Math.max(...counts);
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const month = new Intl.DateTimeFormat(lang, { month: "short" });
  const dayMark = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  const rowLabels = Array.from({ length: 7 }, (_, r) => dayMark.format(new Date(MONDAY.getFullYear(), MONDAY.getMonth(), MONDAY.getDate() + r)));
  const describe = (cell: number) => {
    const i = cell - offset;
    return t("home.heatmapDay", {
      date: i === history.length - 1 ? t("stats.todayLabel") : date.format(history[i]!.dayStartMs),
      n: formatNumber(counts[i]!, lang),
    });
  };

  return (
    <section className="stat-card card-history history" aria-label={t("home.history")} key={history.at(-1)!.dayStartMs}>
      <header className="stat-card-head">
        <h2>{t("home.history")}</h2>
        <span className="stat-card-meta">{t("home.months3")}</span>
      </header>
      {active ? <>
        <p className="plot-summary">
          <strong>{t("home.historyCount", { n: formatNumber(total, lang) })}</strong>
          <span>{t("home.activityDays", { n: active })}</span>
          {streak > 0 && <span className="streak-pill">{t("stats.streak", { n: formatNumber(streak, lang) })}</span>}
        </p>
        <div className="history-plot" style={{ "--hm-cols": weeks } as CSSProperties}>
          <div className="heatmap-months" aria-hidden="true">
            {history.map(({ dayStartMs }, i) => {
              const week = Math.floor((offset + i) / 7);
              if (new Date(dayStartMs).getDate() !== 1 || week > weeks - 2) return null;
              return <span key={i} style={{ gridColumn: `${week + 1} / span ${Math.min(3, weeks - week)}` }}>{month.format(dayStartMs)}</span>;
            })}
          </div>
          <div className="heatmap-frame">
            <div className="heatmap-weekdays" aria-hidden="true">
              {rowLabels.map((label, r) => (
                <span key={r}>{r % 2 === 0 ? label : ""}</span>
              ))}
            </div>
            <div className="heatmap" {...plot.props} aria-label={t("home.breakdown")} aria-valuetext={describe(plot.cursor)}>
              {Array.from({ length: weeks * 7 }, (_, cell) => {
                const i = cell - offset;
                if (i < 0 || i >= history.length) return <i key={cell} aria-hidden="true" className="is-pad" />;
                return (
                  <i key={cell} aria-hidden="true" data-level={Math.ceil(4 * Math.sqrt(counts[i]! / max))}
                    className={cell === todayCell ? "is-today" : cell === plot.selected ? "is-selected" : ""} />
                );
              })}
            </div>
          </div>
        </div>
        <div className="plot-foot history-bottom">
          <span className="plot-readout">
            {plot.selected !== null && (
              <>
                {describe(plot.selected)}
                {plot.selected === todayCell && newItems > 0 && ` · ${t("home.newLearned", { n: formatNumber(newItems, lang) })}`}
              </>
            )}
          </span>
          <div className="heatmap-key" aria-hidden="true">
            {t("home.fewer")}{[0, 1, 2, 3, 4].map(n => <i key={n} data-level={n} />)}{t("home.more")}
          </div>
        </div>
      </> : <p className="plot-empty">{t("home.emptyRhythm")}</p>}
    </section>
  );
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function hourRange(h: number) {
  return `${pad2(h)}:00–${pad2((h + 1) % 24)}:00`;
}

const DAY_PERIODS = [
  { key: "stats.hoursPeriod.morning" as const, range: "05:00–11:00", hours: [5, 6, 7, 8, 9, 10] },
  { key: "stats.hoursPeriod.day" as const, range: "11:00–18:00", hours: [11, 12, 13, 14, 15, 16, 17] },
  { key: "stats.hoursPeriod.evening" as const, range: "18:00–23:00", hours: [18, 19, 20, 21, 22] },
  { key: "stats.hoursPeriod.night" as const, range: "23:00–05:00", hours: [23, 0, 1, 2, 3, 4] },
];

export function StudyHoursCard({ byHour }: { byHour: number[] }) {
  const t = useT();
  const lang = useLang();
  const counts = byHour.length === 24 ? byHour : new Array<number>(24).fill(0);
  const total = counts.reduce((a, b) => a + b, 0);
  const max = Math.max(...counts);
  const peak = counts.indexOf(max);
  const plot = usePlot(24, 1, max > 0 ? peak : 0);
  const active = plot.selected ?? (max > 0 ? peak : 0);
  const share = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);
  const topPeriod = DAY_PERIODS
    .map((p) => ({ ...p, sum: p.hours.reduce((acc, h) => acc + counts[h]!, 0) }))
    .reduce((best, cur) => (cur.sum > best.sum ? cur : best));
  const describe = (h: number) =>
    t("stats.hoursDetail", {
      range: hourRange(h),
      n: formatNumber(counts[h]!, lang),
      pct: share(counts[h]!),
    });
  const ticks = [0, 6, 12, 18, 24];

  return (
    <section className="stat-card card-hours" aria-label={t("stats.studyHours")}>
      <header className="stat-card-head">
        <h2>{t("stats.studyHours")}</h2>
        <span className="stat-card-meta">{t("home.months3")}</span>
      </header>
      {total > 0 ? (
        <>
          <p className="plot-summary">
            <strong>{t(topPeriod.key)}</strong>
            <span>{t("stats.hoursPeriodShare", { range: topPeriod.range, pct: share(topPeriod.sum) })}</span>
          </p>
          <div className="hours-plot">
            <div
              className="hours-cols"
              {...plot.props}
              aria-orientation="horizontal"
              aria-label={t("stats.hoursSub")}
              aria-valuetext={describe(plot.cursor)}
            >
              {counts.map((v, h) => {
                const selected = active === h;
                return (
                  <div className={`hour-col${selected ? " is-selected" : ""}${v === 0 ? " is-empty" : ""}`} key={h} aria-hidden="true">
                    <i style={{ height: v ? `max(4px, ${(100 * v) / max}%)` : undefined }} />
                  </div>
                );
              })}
            </div>
            <div className="hours-axis" aria-hidden="true">
              {ticks.map((h) => (
                <span
                  key={h}
                  className={h === 0 ? "is-start" : h === 24 ? "is-end" : undefined}
                  style={{ left: `${(h / 24) * 100}%` }}
                >
                  {t("stats.hourTick", { h })}
                </span>
              ))}
            </div>
          </div>
          <p className="plot-foot plot-readout">
            {plot.selected !== null ? describe(plot.selected) : ""}
          </p>
        </>
      ) : (
        <p className="plot-empty">{t("home.emptyRhythm")}</p>
      )}
    </section>
  );
}
