import { useCallback, useEffect, useState } from "react";
import type { DailyReviewCount, DeckNode, Id, Stats } from "@wengu/core";

import cards from "../ui/welcome-cards.svg";
import { StudyPlan } from "./StudyPlan.tsx";
import { navigate, routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatDuration, formatNumber, formatPercent } from "../lib/format.ts";
import { useLang, useT, type Lang, type Translate } from "../lib/i18n.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { deckColor } from "../lib/theme.ts";
import { DeckNameDialog } from "./DeckNameDialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Menu } from "../ui/Menu.tsx";

/** Anki's "Default" deck is hidden while it is empty and has no subdecks. */
export function visibleRoots(tree: DeckNode[]): DeckNode[] {
  return tree.filter((d) => !(d.id === 1 && d.totalItems === 0 && d.children.length === 0));
}

export const dueOf = (d: DeckNode) => d.counts.new + d.counts.learning + d.counts.review;
const HEATMAP_WEEKS = 28;
const HISTORY_DAYS = HEATMAP_WEEKS * 7;
const PERIODS = [7, 30, HISTORY_DAYS] as const;
type Period = (typeof PERIODS)[number];

function StudyOverview({ stats, retry }: { stats: Stats | null; retry(): void }) {
  const t = useT();
  const lang = useLang();
  const [period, setPeriod] = useState<Period>(7);
  if (!stats) {
    return <div className="overview-error" role="alert">
      {t("home.historyError")} <button type="button" className="btn btn-ghost" onClick={retry}>{t("common.retry")}</button>
    </div>;
  }
  const { today, history, retention } = stats;
  const values = history.slice(-period);
  const count = values.reduce((sum, day) => sum + day.reviews, 0);
  const active = values.filter(day => day.reviews > 0).length;
  const metrics = [
    [t("home.reviewsToday"), formatNumber(today.reviews, lang)],
    [t("home.newToday"), formatNumber(today.newItems, lang)],
    [t("home.timeToday"), formatDuration(today.timeMs, t)],
    [t("home.retention"), formatPercent(retention.last30Days.rate, lang, 1)],
  ] as const;
  return (
    <div className="study-overview" data-testid="study-overview">
      <dl className="study-measures">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <section className="activity" aria-label={t("home.trend")}>
        <div className="activity-head">
          <h2>{t("home.trend")}</h2>
          <div className="seg" role="group" aria-label={t("home.range")}>
            {PERIODS.map(days => (
              <button type="button" key={days} aria-pressed={days === period}
                className={days === period ? "is-on" : ""} onClick={() => setPeriod(days)}>
                {t(days === 7 ? "home.days7" : days === 30 ? "home.days30" : "home.weeks28")}
              </button>
            ))}
          </div>
        </div>
        {count > 0 ? (
          <>
            <div className="activity-caption">
              <span>{count === 1 ? t("home.oneReview") : t("home.periodCount", { n: formatNumber(count, lang) })}</span>
              <span>{active === 1 ? t("home.activityDay") : t("home.activityDays", { n: active })}</span>
            </div>
            {period === HISTORY_DAYS
              ? <ReviewHeatmap history={values} weeks={HEATMAP_WEEKS} t={t} lang={lang} />
              : <DailyTrend key={period} days={values} t={t} lang={lang} />}
          </>
        ) : (
          <div className="activity-empty">
            <img src={cards} width="125" height="66" alt="" />
            <p>{history.some(day => day.reviews > 0) ? t("stats.noData") : t("home.emptyRhythm")}</p>
          </div>
        )}
      </section>
    </div>
  );
}

/** The slider and the plotted points share endpoints. Date labels come from the scheduler's days. */
function DailyTrend({ days, t, lang }: { days: DailyReviewCount[]; t: Translate; lang: Lang }) {
  const [index, setIndex] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(day => day.reviews));
  const compact = new Intl.NumberFormat(lang === "zh" ? "zh-CN" : "en", { notation: "compact", maximumFractionDigits: 1 });
  const last = days.length - 1;
  const date = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { month: "numeric", day: "numeric" });
  const describe = (day: DailyReviewCount) => t(day.reviews === 1 ? "home.heatmapOne" : "home.heatmapDay", {
    date: date.format(day.dayStartMs), n: formatNumber(day.reviews, lang),
  });
  const points = days.map((day, i) => ({
    x: 100 * i / Math.max(1, last),
    y: 100 - (day.reviews / max) * 80,
  }));
  const path = points.map(({ x, y }) => `${x},${y}`).join(" ");
  const cursor = Math.min(index ?? last, last);
  const day = days[cursor]!;
  return (
    <div className="daily-trend" data-testid="daily-trend" role="group" aria-label={t("home.breakdown")}>
      <div className="trend-plot" onPointerMove={event => {
        if (event.pointerType !== "mouse") return;
        const rect = event.currentTarget.getBoundingClientRect();
        const fraction = (event.clientX - rect.left) / rect.width;
        setIndex(Math.round(Math.min(1, Math.max(0, fraction)) * last));
      }} onPointerLeave={event => {
        if (event.pointerType === "mouse" && !event.currentTarget.matches(":focus-within")) setIndex(null);
      }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="trend-grid" d="M0 20H100 M0 60H100 M0 100H100" />
          <polygon points={`0,100 ${path} 100,100`} />
          <polyline points={path} />
        </svg>
        {points.map(({ x, y }, i) => {
          const tick = last === 6 || i === 0 || i === last || i % 6 === 0;
          return (
            <div className="trend-day" key={days[i]!.dayStartMs} style={{ left: `${x}%` }}>
              {(last === 6 || i === cursor) && <i className={i === cursor ? "current" : ""} style={{ top: `${y}%` }} />}
              {(last === 6 || i === cursor) && (
                <b aria-hidden="true" style={{ top: `${y}%` }}>{compact.format(days[i]!.reviews)}</b>
              )}
              {tick && <span>{i === last ? t("stats.todayLabel") : date.format(days[i]!.dayStartMs)}</span>}
            </div>
          );
        })}
        <input type="range" min={0} max={last} value={cursor} aria-label={t("home.breakdown")}
          aria-valuetext={describe(day)} onChange={e => setIndex(e.currentTarget.valueAsNumber)}
          onFocus={() => setIndex(cursor)} onBlur={() => setIndex(null)} />
      </div>
      {index !== null && <span className="trend-readout">{describe(day)}</span>}
      <ul className="sr-only">{days.map(d => <li key={d.dayStartMs}>{describe(d)}</li>)}</ul>
    </div>
  );
}

export function Decks() {
  const { db, version, changed, openImport, openExport } = useApp();
  const t = useT();
  const lang = useLang();
  const [tree, setTree] = useState<DeckNode[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "rename"; deck: DeckNode } | null>(null);

  const load = useCallback(async () => {
    const [tr, st] = await Promise.all([db.deckTree(), db.stats({ days: 1, historyDays: HISTORY_DAYS }).catch(() => null)]);
    setTree(tr);
    setStats(st);
  }, [db]);

  useEffect(() => {
    void load();
    // Counts change at the day rollover and when learning cards come due.
    const timer = setInterval(() => void load(), 60_000);
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [load, version]);

  const roots = tree ? visibleRoots(tree) : [];
  const [planning, setPlanning] = useState<DeckNode | null>(null);
  const limited = roots.reduce((n, d) => n + d.limitedReviews, 0);
  const due = roots.reduce((a, d) => a + dueOf(d), 0);
  usePageScroll(tree !== null);

  // Space starts studying all decks, like the primary button.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || due === 0) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.tagName === "BUTTON" || tgt.tagName === "A" || tgt.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      navigate({ name: "review", deckId: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [due]);

  if (!tree) return <div className="page" aria-busy="true" />;

  const n = (v: number) => formatNumber(v, lang);
  const sum = roots.reduce(
    (a, d) => ({ new: a.new + d.counts.new, learning: a.learning + d.counts.learning, review: a.review + d.counts.review }),
    { new: 0, learning: 0, review: 0 },
  );
  const minutes = Math.max(1, Math.round((sum.new * 25 + sum.learning * 10 + sum.review * 9) / 60));
  const totalCards = roots.reduce((a, d) => a + d.totalItems, 0);
  const today = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", {
    weekday: "long", month: "long", day: "numeric",
  }).format(stats?.history.at(-1)?.dayStartMs ?? Date.now());

  return (
    <div className="page page-home">
      {planning && <StudyPlan deck={planning} close={() => setPlanning(null)} />}
      <header className="day-head"><h1 className="page-title">{t("home.session")}</h1><span>{today}</span></header>
      <div className="home-overview">
        <StudyOverview stats={stats} retry={() => void load()} />
        <section className="study-queue" aria-label={t("home.dueToday")}>
          <div className="queue-summary">
            <strong>{due ? `${n(due)} ${t(due === 1 ? "home.one" : "home.toLearn")}` : t(limited ? "plan.finished" : "home.clear")}</strong>
            {due > 0 && <span>{t("home.estimate", { min: n(minutes) })}</span>}
          </div>
          <p className="hero-breakdown">
            <span>{t("decks.new")} <b>{n(sum.new)}</b></span>
            <span>{t("decks.learning")} <b>{n(sum.learning)}</b></span>
            <span>{t("decks.review")} <b>{n(sum.review)}</b></span>
          </p>
          {due > 0 && (
            <button type="button" className="btn btn-primary" title={`${t("decks.studyAll")} (Space)`} onClick={() => navigate({ name: "review", deckId: null })}>
              {t("decks.studyAll")}
              <Icon name="arrowRight" size={18} />
            </button>
          )}
          {limited > 0 && <p className="plan-status">{t("plan.limited", { n: n(limited) })}</p>}
        </section>
      </div>

      <section className="deck-section">
        <header className="deck-section-head">
          <h2>
            {t("decks.title")} <small>{t("home.decksSum", { n: n(roots.length), cards: n(totalCards) })}</small>
          </h2>
          <div className="deck-section-acts">
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setDialog({ kind: "create" })}>
              <Icon name="plus" size={15} /> {t("decks.create")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" aria-label={t("nav.import")} onClick={() => openImport()}>
              <Icon name="import" size={15} /> {t("nav.import")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" aria-label={t("nav.export")} onClick={() => openExport()}>
              <Icon name="export" size={15} /> {t("nav.export")}
            </button>
          </div>
        </header>

        <div className="deck-table" role="table" aria-label={t("decks.title")}>
          <div className="deck-row deck-header" role="row">
            <span role="columnheader" className="deck-name-col">
              {t("decks.title")}
            </span>
            <span role="columnheader" className="num">
              {t("decks.new")}
            </span>
            <span role="columnheader" className="num">
              {t("decks.learning")}
            </span>
            <span role="columnheader" className="num">
              {t("decks.review")}
            </span>
            <span role="columnheader" className="deck-actions-col">
              <span className="sr-only">{t("common.more")}</span>
            </span>
          </div>
          {roots.length === 0 && <p className="empty-line">{t("decks.empty")}</p>}
          {roots.map((d) => (
            <DeckRows
              key={d.id}
              deck={d}
              depth={0}
              color={deckColor(d.name)[0]}
              onPlan={setPlanning}
              onRename={(deck) => setDialog({ kind: "rename", deck })}
              onExport={(id) => openExport(id)}
            />
          ))}
        </div>
      </section>

      <DeckNameDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSubmit={async (name) => {
          if (!dialog) return;
          if (dialog.kind === "create") await db.createDeck(name);
          else await db.renameDeck(dialog.deck.id, name);
          setDialog(null);
          await changed();
        }}
      />
    </div>
  );
}

/** Responsive monochrome daily review heatmap ending today; cells scale fluidly without overflow. */
function ReviewHeatmap({ history, weeks, t, lang }: { history: DailyReviewCount[]; weeks: number; t: Translate; lang: Lang }) {
  const cells = history;
  const maxReviews = Math.max(12, ...cells.map((c) => c.reviews));
  const levelOf = (reviews: number) => {
    if (reviews <= 0) return 0;
    const ratio = reviews / maxReviews;
    if (ratio <= 0.25) return 1;
    if (ratio <= 0.5) return 2;
    if (ratio <= 0.78) return 3;
    return 4;
  };

  const dateFmt = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { month: "short", day: "numeric" });
  const monthFmt = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", { month: "short" });
  const markCount = 5;
  const monthMarks: string[] = [];
  for (let i = 0; i < markCount; i++) {
    const w = Math.floor(i * weeks / markCount);
    monthMarks.push(monthFmt.format(new Date(cells[w * 7]!.dayStartMs)));
  }

  const columns = Array.from({ length: weeks }, (_, w) => cells.slice(w * 7, w * 7 + 7));

  return (
    <div className="heatmap-wrap">
      <div className="heatmap" style={{ "--weeks": weeks } as React.CSSProperties} role="img" aria-label={t("home.heatmap", { n: weeks })}>
        {columns.map((col, w) => (
          <div key={w} className="hm-col">
            {col.map((c, d) => {
              const idx = w * 7 + d;
              const lvl = levelOf(c.reviews);
              const isToday = idx === cells.length - 1;
              const label = t(c.reviews === 1 ? "home.heatmapOne" : "home.heatmapDay", { date: dateFmt.format(new Date(c.dayStartMs)), n: formatNumber(c.reviews, lang) });
              return <i key={d} className={`${lvl ? `l${lvl}` : ""} ${isToday ? "is-today" : ""}`} title={label} />;
            })}
          </div>
        ))}
      </div>
      <div className="heatmap-foot" aria-hidden="true">
        {monthMarks.map((m, i) => (
          <span key={i}>{m}</span>
        ))}
        <span>{t("stats.todayLabel")}</span>
      </div>
    </div>
  );
}

function DeckRows(props: { deck: DeckNode; depth: number; color: string; onPlan(d: DeckNode): void; onRename(d: DeckNode): void; onExport(id: Id): void }) {
  const { deck, depth } = props;
  const t = useT();
  const lang = useLang();
  const settings = useSettings();
  const key = String(deck.id);
  const collapsed = settings.collapsedDecks[key] ?? deck.collapsed;
  const hasKids = deck.children.length > 0;
  const n = (v: number) => (
    <span className={v === 0 ? "zero" : undefined} aria-label={formatNumber(v, lang)}>
      {formatNumber(v, lang)}
    </span>
  );
  const due = deck.counts.new + deck.counts.learning + deck.counts.review;
  return (
    <>
      <div className={`deck-row ${due === 0 ? "deck-idle" : ""}`} role="row" data-testid="deck-row" data-deck={deck.name}>
        <span role="cell" className="deck-name-col" style={{ paddingInlineStart: `min(${depth * 22}px, 25%)` }}>
          {hasKids ? (
            <button
              type="button"
              className="icon-btn icon-btn-sm twisty"
              aria-expanded={!collapsed}
              aria-label={t(collapsed ? "decks.expand" : "decks.collapse", { name: deck.shortName })}
              onClick={() => updateSettings((s) => ({ collapsedDecks: { ...s.collapsedDecks, [key]: !collapsed } }))}
            >
              <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={15} />
            </button>
          ) : (
            <span className="twisty-space" />
          )}
          {depth === 0 && <span className="deck-stack" style={{ color: props.color }} aria-hidden="true"><i /><i /><i /></span>}
          <a className="deck-link" href={routeHash({ name: "deck", deckId: deck.id })} title={deck.name}>
            {deck.shortName}
            {deck.kind === "filtered" && <span className="pill">{t("decks.filtered")}</span>}
          </a>
          <span className="deck-total">{t(deck.totalItems === 1 ? "decks.card" : "decks.cards", { n: formatNumber(deck.totalItems, lang) })}</span>
        </span>
        <span role="cell" className="num c-new">
          <span className="queue-label">{t("decks.new")}</span>{n(deck.counts.new)}
        </span>
        <span role="cell" className="num c-learn">
          <span className="queue-label">{t("decks.learning")}</span>{n(deck.counts.learning)}
        </span>
        <span role="cell" className="num c-review">
          <span className="queue-label">{t("decks.review")}</span>{n(deck.counts.review)}
        </span>
        <span role="cell" className="deck-actions-col">
          <Menu
            label={t("decks.actions", { name: deck.shortName })}
            trigger={<Icon name="more" />}
            items={[
              { label: t("decks.study"), onSelect: () => navigate({ name: "review", deckId: deck.id }) },
              { label: t("decks.browse"), onSelect: () => navigate({ name: "browse", deckId: deck.id, noteId: null }) },
              ...(deck.plan ? [{ label: t("plan.title"), onSelect: () => props.onPlan(deck) }] : []),
              { label: t("common.rename"), onSelect: () => props.onRename(deck) },
              { label: t("decks.export"), onSelect: () => props.onExport(deck.id) },
            ]}
          />
        </span>
      </div>
      {hasKids && !collapsed && deck.children.map((c) => <DeckRows key={c.id} {...props} deck={c} depth={depth + 1} />)}
    </>
  );
}
