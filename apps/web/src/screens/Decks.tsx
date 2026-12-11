import { useCallback, useEffect, useState } from "react";
import type { DailyReviewCount, DeckNode, Id, Stats } from "@wengu/core";

import { navigate, routeHash, useApp } from "../lib/app.tsx";
import { formatNumber } from "../lib/format.ts";
import { useLang, useT, type Lang, type Translate } from "../lib/i18n.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { deckColor } from "../lib/theme.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Menu } from "../ui/Menu.tsx";

/** Anki's "Default" deck is hidden while it is empty and has no subdecks. */
export function visibleRoots(tree: DeckNode[]): DeckNode[] {
  return tree.filter((d) => !(d.id === 1 && d.totalItems === 0 && d.children.length === 0));
}

export const dueOf = (d: DeckNode) => d.counts.new + d.counts.learning + d.counts.review;
const MAX_HEATMAP_WEEKS = 28;
const MAX_HEATMAP_DAYS = MAX_HEATMAP_WEEKS * 7;

/** Picks how many weeks fit cleanly without overflowing on narrow viewports. */
function useHeatmapWeeks(): number {
  const measure = () => {
    if (typeof window === "undefined") return MAX_HEATMAP_WEEKS;
    if (window.innerWidth <= 560) return 16;
    if (window.innerWidth <= 920) return 22;
    return MAX_HEATMAP_WEEKS;
  };
  const [weeks, setWeeks] = useState(measure);
  useEffect(() => {
    const onResize = () => setWeeks(measure());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return weeks;
}

export function Decks() {
  const { db, version, changed, openImport, openExport } = useApp();
  const t = useT();
  const lang = useLang();
  const [tree, setTree] = useState<DeckNode[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "rename"; deck: DeckNode } | null>(null);

  const load = useCallback(async () => {
    const [tr, st] = await Promise.all([db.deckTree(), db.stats({ days: 1, historyDays: MAX_HEATMAP_DAYS }).catch(() => null)]);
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
  const due = roots.reduce((a, d) => a + dueOf(d), 0);
  const heatmapWeeks = useHeatmapWeeks();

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
  const r30 = stats?.retention.last30Days.rate ?? null;
  const pct30 = r30 === null ? null : Math.round(r30 * 1000) / 10;
  const learned = stats ? stats.totals.learning + stats.totals.review : 0;

  return (
    <div className="page page-home">
      <div className="home-overview blk">
        <section className={`hero-quiet ${due ? "" : "is-clear"}`}>
          <p className="kicker">{t(due ? "home.dueToday" : "home.todayDone")}</p>
          <p className="hero-num">
            <b>{n(due)}</b>
            <span>{due ? t("home.dueSub", { min: n(minutes) }) : t("home.doneSub")}</span>
          </p>
          <p className="hero-breakdown">
            <span className={sum.new ? "" : "is-zero"}>
              {t("decks.new")} <b className="mono">{n(sum.new)}</b>
            </span>
            <i className="dot-sep" aria-hidden="true" />
            <span className={sum.learning ? "" : "is-zero"}>
              {t("decks.learning")} <b className="mono">{n(sum.learning)}</b>
            </span>
            <i className="dot-sep" aria-hidden="true" />
            <span className={sum.review ? "" : "is-zero"}>
              {t("decks.review")} <b className="mono">{n(sum.review)}</b>
            </span>
          </p>
          <div className="hero-acts">
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: "review", deckId: null })} disabled={due === 0}>
              {t("decks.studyAll")}
              <kbd>Space</kbd>
            </button>
          </div>
        </section>

        <section className="rhythm-panel" aria-label={t("home.heatmap", { n: heatmapWeeks })}>
          <header className="rhythm-head">
            <span className="kicker">{t("home.heatmap", { n: heatmapWeeks })}</span>
            <div className="rhythm-metrics">
              <span>
                {t("home.retention30")} <b className="mono">{pct30 === null ? "—" : `${n(pct30)}%`}</b>
              </span>
              <span>
                {t("home.learned")} <b className="mono">{n(learned)}</b>
              </span>
              <a className="rhythm-more" href={routeHash({ name: "stats" })}>
                {t("nav.stats")} <Icon name="chevronRight" size={14} />
              </a>
            </div>
          </header>
          <ReviewHeatmap history={stats?.history ?? []} weeks={heatmapWeeks} t={t} lang={lang} />
        </section>
      </div>

      <section className="deck-section">
        <header className="deck-section-head">
          <h2>
            {t("decks.title")} <small>{t("home.decksSum", { n: n(roots.length), cards: n(totalCards) })}</small>
          </h2>
          <div className="deck-section-acts">
            <a className="btn btn-quiet btn-small deck-search-btn" href={routeHash({ name: "browse", deckId: null, noteId: null })} aria-label={t("nav.browse")} title={`${t("nav.search")} (/)`}>
              <Icon name="browse" size={15} />
              <span>{t("home.search")}</span>
              <kbd>/</kbd>
            </a>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setDialog({ kind: "create" })}>
              <Icon name="plus" size={15} /> {t("decks.create")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => openImport()}>
              <Icon name="import" size={15} /> {t("nav.import")}
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => openExport()}>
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
  const days = weeks * 7;
  const cells: DailyReviewCount[] =
    history.length >= days
      ? history.slice(history.length - days)
      : Array.from({ length: days }, (_, i) => ({
          dayStartMs: Date.now() - (days - 1 - i) * 86_400_000,
          reviews: 0,
        }));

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
  const markCount = weeks <= 16 ? 3 : 5;
  const monthMarks: string[] = [];
  for (let i = 0; i < markCount; i++) {
    const w = Math.floor((i * (weeks - 2)) / markCount);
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
              const label = t("home.heatmapDay", { date: dateFmt.format(new Date(c.dayStartMs)), n: formatNumber(c.reviews, lang) });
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

function DeckRows(props: { deck: DeckNode; depth: number; color: string; onRename(d: DeckNode): void; onExport(id: Id): void }) {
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
        <span role="cell" className="deck-name-col" style={{ paddingInlineStart: depth * 22 }}>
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
          {depth === 0 && <i className="deck-dot" style={{ background: props.color }} aria-hidden="true" />}
          <a className="deck-link" href={routeHash({ name: "deck", deckId: deck.id })} title={deck.name}>
            {deck.shortName}
            {deck.kind === "filtered" && <span className="pill">{t("decks.filtered")}</span>}
          </a>
          <span className="deck-total">{t("decks.cards", { n: formatNumber(deck.totalItems, lang) })}</span>
        </span>
        <span role="cell" className="num c-new">
          {n(deck.counts.new)}
        </span>
        <span role="cell" className="num c-learn">
          {n(deck.counts.learning)}
        </span>
        <span role="cell" className="num c-review">
          {n(deck.counts.review)}
        </span>
        <span role="cell" className="deck-actions-col">
          <Menu
            label={t("decks.actions", { name: deck.shortName })}
            trigger={<Icon name="more" />}
            items={[
              { label: t("decks.study"), onSelect: () => navigate({ name: "review", deckId: deck.id }) },
              { label: t("decks.browse"), onSelect: () => navigate({ name: "browse", deckId: deck.id, noteId: null }) },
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

function DeckNameDialog(props: {
  state: { kind: "create" } | { kind: "rename"; deck: DeckNode } | null;
  onClose(): void;
  onSubmit(name: string): Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { state } = props;
  useEffect(() => {
    setName(state?.kind === "rename" ? state.deck.name : "");
    setError(null);
  }, [state]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = name.trim();
    if (!v) return;
    setBusy(true);
    try {
      await props.onSubmit(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!state} title={t(state?.kind === "rename" ? "decks.renameTitle" : "decks.createTitle")} onClose={props.onClose} width="sm">
      <form onSubmit={submit} className="form">
        <label className="field">
          <span className="field-label">{t("decks.nameLabel")}</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          <span className="field-hint">{t("decks.nameHint")}</span>
        </label>
        {error && <p className="error-text">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>
            {t(state?.kind === "rename" ? "common.rename" : "common.create")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
