import { useState } from "react";
import type { DailyRetention, RetentionSample, Stats } from "@wengu/core";

import { formatCompact, formatNumber, formatPercent } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number) {
  const s = polar(cx, cy, r, startDeg);
  const e = polar(cx, cy, r, endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

function retentionColor(rate: number | null) {
  if (rate === null) return "var(--c-line-strong)";
  if (rate >= 0.85) return "var(--c-good)";
  if (rate >= 0.75) return "var(--c-tea)";
  return "var(--c-again)";
}

function RetentionSparkline({ trend }: { trend: DailyRetention[] }) {
  const t = useT();
  const lang = useLang();
  const [hovered, setHovered] = useState<number | null>(null);
  const points = trend
    .map((d, i) => {
      const total = d.passed + d.failed;
      return total > 0 ? { i, dayStartMs: d.dayStartMs, passed: d.passed, total, rate: d.passed / total } : null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (points.length < 2) return null;

  const W = 380;
  const H = 56;
  const padX = 5;
  const padTop = 7;
  const padBot = 5;
  const minRate = Math.min(0.6, Math.floor((Math.min(...points.map((p) => p.rate)) - 0.05) * 20) / 20);
  const span = Math.max(0.1, 1 - minRate);
  const toX = (i: number) => padX + (i / Math.max(1, trend.length - 1)) * (W - padX * 2);
  const toY = (r: number) => padTop + ((1 - Math.min(1, Math.max(minRate, r))) / span) * (H - padTop - padBot);

  const coords = points.map((p) => ({ ...p, x: toX(p.i), y: toY(p.rate) }));
  const line = coords.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const area = `${line} L ${coords.at(-1)!.x.toFixed(1)} ${H - padBot} L ${coords[0]!.x.toFixed(1)} ${H - padBot} Z`;
  const ref90Y = toY(0.9);
  const active = hovered !== null ? coords[hovered] ?? null : null;
  const dateFmt = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const shortDate = new Intl.DateTimeFormat(lang, { month: "numeric", day: "numeric" });

  return (
    <div className="ret-trend">
      <div className="ret-trend-head">
        <span className={active ? "is-active" : undefined}>
          {active
            ? t("stats.retentionDay", {
              date: dateFmt.format(active.dayStartMs),
              rate: formatPercent(active.rate, lang, 1),
              passed: formatNumber(active.passed, lang),
              total: formatNumber(active.total, lang),
            })
            : t("stats.retentionTrend")}
        </span>
        {!active && (
          <span className="ret-ref">
            <i className="ret-ref-dash" aria-hidden="true" />
            {t("stats.retentionRef")}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="ret-spark"
        role="img"
        aria-label={t("stats.retentionTrend")}
        onPointerLeave={() => setHovered(null)}
      >
        <defs>
          <linearGradient id="ret-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--c-good)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--c-good)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={ref90Y} x2={W - padX} y2={ref90Y} className="ret-ref-line" />
        <path d={area} fill="url(#ret-area-grad)" />
        <path d={line} className="ret-line" />
        {coords.map((p, idx) => (
          <g key={p.i} onPointerEnter={() => setHovered(idx)} onClick={() => setHovered(idx)}>
            <circle cx={p.x} cy={p.y} r={8} fill="transparent" />
            <circle
              cx={p.x}
              cy={p.y}
              r={hovered === idx ? 3.5 : idx === coords.length - 1 && hovered === null ? 2.5 : 0}
              className="ret-dot"
            />
          </g>
        ))}
      </svg>
      <div className="ret-trend-axis" aria-hidden="true">
        <span>{shortDate.format(trend[0]!.dayStartMs)}</span>
        <span>{t("stats.todayLabel")}</span>
      </div>
    </div>
  );
}

function RetentionMeter({ label, sample, delta }: { label: MessageKey; sample: RetentionSample; delta?: number | null }) {
  const t = useT();
  const lang = useLang();
  const total = sample.passed + sample.failed;
  const pct = sample.rate !== null ? Math.max(0, Math.min(100, sample.rate * 100)) : 0;
  const color = retentionColor(sample.rate);
  const deltaText = delta !== null && delta !== undefined && Math.abs(delta) >= 0.0005
    ? `${delta > 0 ? "+" : ""}${(delta * 100).toFixed(1)}%`
    : null;

  return (
    <div className="ret-meter">
      <div className="ret-meter-top">
        <span className="ret-meter-left">
          <span className="ret-meter-label">{t(label)}</span>
          <span className="ret-meter-count">
            {total ? `${formatNumber(sample.passed, lang)}/${formatNumber(total, lang)}` : t("stats.noData")}
          </span>
        </span>
        <span className="ret-meter-right">
          {deltaText && <em className={`ret-delta ${delta! >= 0 ? "is-up" : "is-down"}`}>{deltaText}</em>}
          <strong>{formatPercent(sample.rate, lang, 1)}</strong>
        </span>
      </div>
      <div className="ret-track" aria-hidden="true">
        <i style={{ width: `${pct}%`, background: color }} />
        <span className="ret-tick90" />
      </div>
    </div>
  );
}

export function RetentionCard({ stats }: { stats: Stats }) {
  const t = useT();
  const lang = useLang();
  const { last7Days, last30Days, mature30Days } = stats.retention;
  const total30 = last30Days.passed + last30Days.failed;
  const startDeg = 155;
  const sweepDeg = 230;
  const cx = 68;
  const cy = 66;
  const r = 50;
  const track = arcPath(cx, cy, r, startDeg, startDeg + sweepDeg);
  const clamped = last30Days.rate !== null ? Math.max(0.01, Math.min(1, last30Days.rate)) : 0;
  const fill = clamped > 0 ? arcPath(cx, cy, r, startDeg, startDeg + sweepDeg * clamped) : null;
  const tick90In = polar(cx, cy, r - 6.5, startDeg + sweepDeg * 0.9);
  const tick90Out = polar(cx, cy, r + 6.5, startDeg + sweepDeg * 0.9);
  const delta7 = last7Days.rate !== null && last30Days.rate !== null ? last7Days.rate - last30Days.rate : null;

  return (
    <section className="stat-card card-retention" aria-label={t("stats.retention")}>
      <header className="stat-card-head">
        <h2>{t("stats.retention")}</h2>
        <span className="stat-card-meta">{t("stats.last30")}</span>
      </header>
      <div className="ret-main">
        <div className="ret-gauge-wrap">
          <svg viewBox="0 0 136 108" className="ret-gauge" role="img" aria-label={`${t("stats.last30")} ${formatPercent(last30Days.rate, lang, 1)}`}>
            <path d={track} className="ret-gauge-track" />
            {fill && <path d={fill} className="ret-gauge-fill" style={{ stroke: retentionColor(last30Days.rate) }} />}
            <line x1={tick90In.x} y1={tick90In.y} x2={tick90Out.x} y2={tick90Out.y} className="ret-gauge-tick-bg" />
            <line x1={tick90In.x} y1={tick90In.y} x2={tick90Out.x} y2={tick90Out.y} className="ret-gauge-tick" />
            <text x={cx} y={cy + 3} className="ret-gauge-val">{formatPercent(last30Days.rate, lang, 1)}</text>
            <text x={cx} y={cy + 20} className="ret-gauge-sub">
              {total30 ? `${formatCompact(last30Days.passed, lang)} / ${formatCompact(total30, lang)}` : t("stats.noData")}
            </text>
          </svg>
        </div>
        <div className="ret-meters">
          <RetentionMeter label="stats.last7" sample={last7Days} delta={delta7} />
          <RetentionMeter label="stats.matureShort" sample={mature30Days} />
        </div>
      </div>
      <RetentionSparkline trend={stats.retentionTrend} />
    </section>
  );
}

export function CollectionCard({ stats }: { stats: Stats }) {
  const t = useT();
  const lang = useLang();
  const [hovered, setHovered] = useState<string | null>(null);
  const n = (v: number) => formatNumber(v, lang);

  const slices = [
    { key: "review", label: t("decks.review"), count: stats.totals.review, color: "var(--c-review)" },
    { key: "new", label: t("decks.new"), count: stats.totals.new, color: "var(--c-newc)" },
    { key: "learning", label: t("decks.learning"), count: stats.totals.learning, color: "var(--c-learn)" },
    { key: "suspended", label: t("stats.suspended"), count: stats.totals.suspended, color: "var(--c-line-strong)" },
    { key: "buried", label: t("stats.buried"), count: stats.totals.buried, color: "var(--c-faint)" },
  ];
  const totalCards = slices.reduce((sum, s) => sum + s.count, 0);
  const activeSlices = slices.filter((s) => s.count > 0);

  const r = 50;
  const cx = 66;
  const cy = 66;
  const circ = 2 * Math.PI * r;
  const gap = activeSlices.length > 1 ? 2.5 : 0;
  let acc = 0;
  const arcs = activeSlices.map((s) => {
    const frac = s.count / totalCards;
    const len = Math.max(2, frac * circ - gap);
    const offset = -acc * circ;
    acc += frac;
    return { ...s, len, offset };
  });

  const focused = hovered ? slices.find((s) => s.key === hovered) ?? null : null;

  return (
    <section className="stat-card card-collection" aria-label={t("stats.collection")}>
      <header className="stat-card-head">
        <h2>{t("stats.collection")}</h2>
        <span className="stat-card-meta">{t("stats.notesCount", { n: n(stats.totals.knowledgePoints) })}</span>
      </header>
      <div className="col-body">
        <div className="col-donut-wrap">
          <svg viewBox="0 0 132 132" className="col-donut" role="img" aria-label={t("stats.collection")} onPointerLeave={() => setHovered(null)}>
            <circle cx={cx} cy={cy} r={r} className="col-donut-bg" />
            <g transform={`rotate(-90 ${cx} ${cy})`}>
              {arcs.map((a) => (
                <circle
                  key={a.key}
                  cx={cx}
                  cy={cy}
                  r={r}
                  className={`col-donut-seg${hovered === a.key ? " is-active" : hovered ? " is-dim" : ""}`}
                  style={{ stroke: a.color }}
                  strokeDasharray={`${a.len.toFixed(2)} ${(circ - a.len).toFixed(2)}`}
                  strokeDashoffset={a.offset.toFixed(2)}
                  onPointerEnter={() => setHovered(a.key)}
                />
              ))}
            </g>
            <text x={cx} y={cy + 2} className="col-donut-val">
              {formatCompact(focused ? focused.count : totalCards, lang)}
            </text>
            <text x={cx} y={cy + 20} className="col-donut-sub">
              {focused ? focused.label : t("stats.cardsUnit", { n: totalCards })}
            </text>
          </svg>
        </div>
        <ul className="col-legend" onPointerLeave={() => setHovered(null)}>
          {slices.map((s) => {
            const pct = totalCards > 0 ? Math.round((s.count / totalCards) * 100) : 0;
            const cls = [hovered === s.key ? "is-active" : "", s.count === 0 ? "is-zero" : ""].filter(Boolean).join(" ");
            return (
              <li
                key={s.key}
                className={cls || undefined}
                onPointerEnter={() => s.count > 0 && setHovered(s.key)}
              >
                <span className="col-dot" style={{ background: s.color }} />
                <span className="col-name">{s.label}</span>
                <strong className="col-num">{formatCompact(s.count, lang)}</strong>
                <span className="col-pct">{totalCards > 0 && s.count > 0 ? `${pct}%` : ""}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

const INTERVAL_KEYS: MessageKey[] = [
  "stats.interval0",
  "stats.interval1",
  "stats.interval2",
  "stats.interval3",
  "stats.interval4",
];

const INTERVAL_COLORS = [
  "color-mix(in srgb, var(--forecast-bar) 72%, var(--c-surface))",
  "var(--forecast-bar)",
  "color-mix(in srgb, var(--c-good) 52%, var(--c-surface))",
  "color-mix(in srgb, var(--c-good) 78%, var(--c-surface))",
  "var(--c-good)",
];

export function IntervalCard({ stats }: { stats: Stats }) {
  const t = useT();
  const lang = useLang();
  const counts = stats.intervals;
  const total = counts.reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...counts);
  const n = (v: number) => formatNumber(v, lang);

  return (
    <section className="stat-card card-intervals" aria-label={t("stats.memoryDepth")}>
      <header className="stat-card-head">
        <h2>{t("stats.memoryDepth")}</h2>
        <span className="stat-card-meta">{t("home.cardCount", { n: n(total) })}</span>
      </header>
      {total > 0 ? (
        <div className="ivl-bars">
          {counts.map((c, i) => {
            const pct = Math.round((c / total) * 100);
            return (
              <div className={`ivl-row${c === 0 ? " is-zero" : ""}`} key={i}>
                <span className="ivl-label">{t(INTERVAL_KEYS[i]!)}</span>
                <div className="ivl-track" aria-hidden="true">
                  <i style={{ width: c ? `max(4px, ${(100 * c) / max}%)` : 0, background: INTERVAL_COLORS[i] }} />
                </div>
                <strong className="ivl-num">{n(c)}</strong>
                <span className="ivl-pct">{c > 0 ? `${pct}%` : ""}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="plot-empty">{t("stats.memoryDepthEmpty")}</p>
      )}
    </section>
  );
}
