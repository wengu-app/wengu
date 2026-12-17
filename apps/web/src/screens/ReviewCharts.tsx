import { useState, type KeyboardEvent, type PointerEvent } from "react";
import type { DailyReviewCount, Stats } from "@wengu/core";

import { formatNumber } from "../lib/format.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { forecast, reviewDate } from "../lib/reviewDays.ts";

export const FORECAST_DAYS = 7;
const WEEKS = 28;
export const HISTORY_DAYS = WEEKS * 7;

// One keyboard stop per plot. Include the gutters in the hit area for small touch screens.
function usePlot(columns: number, rows: number) {
  const [selected, select] = useState<number | null>(null);
  const last = columns * rows - 1;
  const step = columns === 1 ? 1 : rows;
  const cursor = selected ?? (columns === 1 ? 0 : last);
  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / rect.width * columns);
    const y = Math.floor((e.clientY - rect.top) / rect.height * rows);
    if (x >= 0 && x < columns && y >= 0 && y < rows) select(x * rows + y);
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = {
      Home: 0, End: last, ArrowLeft: cursor - step, ArrowRight: cursor + step,
      ArrowUp: cursor - 1, ArrowDown: cursor + 1,
    };
    if (e.key === " ") e.preventDefault(); // Keep the global study shortcut out of the plot.
    if (!Object.hasOwn(keys, e.key)) return;
    e.preventDefault();
    select(Math.min(last, Math.max(0, keys[e.key]!)));
  }
  return {
    selected, cursor,
    props: {
      role: "slider", tabIndex: 0, "aria-valuemin": 0, "aria-valuemax": last, "aria-valuenow": cursor,
      onKeyDown, onPointerDown: point,
      onPointerMove: point,
      onPointerLeave(e: PointerEvent<HTMLDivElement>) {
        if (e.pointerType === "mouse" && !e.currentTarget.matches(":focus-visible")) select(null);
      },
      onFocus: () => select(current => current ?? cursor), onBlur: () => select(null),
    },
  };
}

function Forecast({ upcoming, today }: { upcoming: number[]; today: number }) {
  const t = useT();
  const lang = useLang();
  const plot = usePlot(1, FORECAST_DAYS);
  const { counts, total } = forecast(upcoming, FORECAST_DAYS);
  const max = Math.max(...counts);
  const peak = counts.indexOf(max);
  const singlePeak = peak === counts.lastIndexOf(max);
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: "short" });
  const shortDate = new Intl.DateTimeFormat(lang, { month: "numeric", day: "numeric" });
  const dates = counts.map((_, i) => reviewDate(today, i + 1));
  const describe = (i: number, highest = false) => t(highest ? "home.peak" : "home.forecastDay", {
    date: date.format(dates[i]!), n: formatNumber(counts[i]!, lang),
  });
  const average = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(total / FORECAST_DAYS);
  return (
    <section className="review-panel forecast" aria-label={t("home.forecast")}>
      <header><h2>{t("home.forecast")}</h2><span>{t("stats.next7")}</span></header>
      {total ? <>
        <p className="plot-summary">
          <strong>{t("home.dueCount", { n: formatNumber(total, lang) })}</strong>
          <span>{t("home.dailyAverage", { n: average })}</span>
        </p>
        <div className="forecast-bars" {...plot.props} aria-orientation="vertical" aria-label={t("home.forecastSub")} aria-valuetext={describe(plot.cursor)}>
          {counts.map((n, i) => (
            <div className={(plot.selected ?? (singlePeak ? peak : null)) === i ? "is-selected" : ""} key={i} aria-hidden="true">
              <span>{i === 0 ? t("home.tomorrow") : weekday.format(dates[i]!)}</span>
              <time>{shortDate.format(dates[i]!)}</time>
              <div className="forecast-track">
                <i style={{ width: n ? `max(2px, ${100 * n / max}%)` : 0 }} />
              </div>
              <b>{formatNumber(n, lang)}</b>
            </div>
          ))}
        </div>
        <p className="plot-detail">
          {plot.selected !== null ? describe(plot.selected) : singlePeak
            ? describe(peak, true) : t("home.sharedPeak", { n: formatNumber(max, lang) })}
        </p>
      </> : <p className="plot-empty">{t("home.noForecast")}</p>}
    </section>
  );
}

function ReviewHistory({ history, newItems }: { history: DailyReviewCount[]; newItems: number }) {
  const t = useT();
  const lang = useLang();
  const plot = usePlot(WEEKS, 7);
  const counts = history.map(day => day.reviews);
  const active = counts.filter(n => n > 0).length;
  const total = counts.reduce((sum, n) => sum + n, 0);
  // Square-root scaling keeps lighter study days visible alongside very busy days.
  const max = Math.max(...counts);
  const date = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const month = new Intl.DateTimeFormat(lang, { month: "short" });
  const describe = (i: number) => t("home.heatmapDay", {
    date: i === history.length - 1 ? t("stats.todayLabel") : date.format(history[i]!.dayStartMs),
    n: formatNumber(counts[i]!, lang),
  });
  return (
    <section className="review-panel history" aria-label={t("home.history")}>
      <header><h2>{t("home.history")}</h2><span>{t("home.weeks28")}</span></header>
      {active ? <>
        <p className="plot-summary">
          <strong>{t("home.historyCount", { n: formatNumber(total, lang) })}</strong>
          <span>{t("home.activityDays", { n: active })}</span>
        </p>
        <div className="history-plot">
          <div className="heatmap-months" aria-hidden="true">
            {history.map(({ dayStartMs }, i) => {
              const week = Math.floor(i / 7);
              // Do not shift a new month into the previous month when the final column is partial.
              if (new Date(dayStartMs).getDate() !== 1 || week > WEEKS - 3) return null;
              return <span key={i} style={{ gridColumn: `${week + 1} / span 3` }}>{month.format(dayStartMs)}</span>;
            })}
          </div>
          <div className="heatmap" {...plot.props} aria-label={t("home.breakdown")} aria-valuetext={describe(plot.cursor)}>
            {counts.map((n, i) => (
              <i key={i} aria-hidden="true" data-level={Math.ceil(4 * Math.sqrt(n / max))}
                className={i === history.length - 1 ? "is-today" : i === plot.selected ? "is-selected" : ""} />
            ))}
          </div>
        </div>
        <div className="plot-detail history-bottom">
          <span>
            {describe(plot.cursor)}
            {plot.cursor === history.length - 1 && newItems > 0 && ` · ${t("home.newLearned", { n: formatNumber(newItems, lang) })}`}
          </span>
          <div className="heatmap-key" aria-hidden="true">
            {t("home.fewer")}{[0, 1, 2, 3, 4].map(n => <i key={n} data-level={n} />)}{t("home.more")}
          </div>
        </div>
      </> : <p className="plot-empty">{t("home.emptyRhythm")}</p>}
    </section>
  );
}

export function ReviewCharts({ stats }: { stats: Stats }) {
  const today = stats.history.at(-1)!.dayStartMs;
  return (
    <div className="review-charts" key={today}>
      <Forecast upcoming={stats.upcoming} today={today} />
      <ReviewHistory history={stats.history} newItems={stats.today.newItems} />
    </div>
  );
}
