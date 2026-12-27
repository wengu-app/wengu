import {Starter} from "./Starter.tsx";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { DeckNode, Id } from "@wengu/core";

import { StudyPlan } from "./StudyPlan.tsx";
import { useKeepAll, usePending } from "../lib/agentReview.ts";
import { navigate, routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatNumber } from "../lib/format.ts";
import { opensDialog, useLang, useT } from "../lib/i18n.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { DeckNameDialog } from "./DeckNameDialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Menu } from "../ui/Menu.tsx";

/** Anki's "Default" deck is hidden while it is empty and has no subdecks. */
export function visibleRoots(tree: DeckNode[]): DeckNode[] {
  return tree.filter((d) => !(d.id === 1 && d.totalItems === 0 && d.children.length === 0));
}

export const dueOf = (d: DeckNode) => d.counts.new + d.counts.learning + d.counts.review;

const queues = ["new", "learning", "review"] as const;
const queueLabels = { new: "decks.new", learning: "decks.learning", review: "home.review" } as const;

export function Decks() {
  const { db, version, changed, openImport, openExport } = useApp();
  const t = useT();
  const lang = useLang();
  const [tree, setTree] = useState<DeckNode[] | null>(null);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "rename"; deck: DeckNode } | null>(null);

  const load = useCallback(async () => {
    setTree(await db.deckTree());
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
  // Parent counts already include descendants and respect the parent’s daily limits.
  const totals = roots.reduce(
    (sum, deck) => {
      for (const queue of queues) sum[queue] += deck.counts[queue];
      return sum;
    },
    { new: 0, learning: 0, review: 0 },
  );
  const due = totals.new + totals.learning + totals.review;
  usePageScroll(tree !== null);

  // Space starts studying all decks, like the primary button.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || due === 0) return;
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
  const today = new Intl.DateTimeFormat(lang === "zh" ? "zh-CN" : "en", {
    weekday: "short", month: "short", day: "numeric",
  }).formatToParts(Date.now()).map(part =>
    lang === "zh" && part.type === "weekday" ? ` ${part.value}` : part.value
  ).join("");

  return (
    <div className="page page-home">
      {planning && <StudyPlan deck={planning} close={() => setPlanning(null)} />}
      <ReviewNotice />
      <QueueSummary
        counts={totals}
        limited={limited}
        deckId={null}
        studyLabel={t("decks.studyAll")}
        testId="study-overview"
        labelledBy="today-title"
        head={
          <header className="day-head">
            <h1 id="today-title">{t("home.session")}</h1>
            <span>{today}</span>
          </header>
        }
      />

      <section className="deck-section">
        <DeckTable
          title={t("decks.title")}
          decks={roots}
          empty={t("decks.empty")}
          onPlan={setPlanning}
          onRename={(deck) => setDialog({ kind: "rename", deck })}
          onExport={(id) => openExport(id)}
        />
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
          {import.meta.env.DEV && <Starter />}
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

export type QueueCounts = { new: number; learning: number; review: number };

/**
 * Today's queue for every deck (home) or one deck: the total with the start action, its split across queues as a bar
 * and a legend, or a finished line with tomorrow's due count.
 */
export function QueueSummary(props: {
  counts: QueueCounts; limited: number; deckId: Id | null; studyLabel: string;
  /** Today's plan was cut below the daily limits, so finishing it is not the same as finishing the deck. */
  planCut?: boolean;
  head?: ReactNode; footer?: ReactNode; testId?: string; labelledBy?: string; studyTestId?: string;
}) {
  const { db, version } = useApp();
  const t = useT();
  const lang = useLang();
  const n = (v: number) => formatNumber(v, lang);
  const { counts, limited, deckId } = props;
  const due = counts.new + counts.learning + counts.review;
  // Only once today is finished: how many reviews come due tomorrow.
  const [tomorrow, setTomorrow] = useState<number | null>(null);
  const finished = due === 0;
  useEffect(() => {
    if (!finished) return setTomorrow(null);
    let live = true;
    void db.stats({ ...(deckId !== null && { deckId }), days: 2, historyDays: 1 })
      .then(s => { if (live) setTomorrow(s.upcoming[1] ?? 0); }, () => {});
    return () => { live = false; };
  }, [db, finished, version, deckId]);
  const study = () => navigate({ name: "review", deckId });
  return (
    <section className="study-overview" data-testid={props.testId} aria-labelledby={props.labelledBy}>
      <div className="study-queue">
        {props.head}
        {due > 0 ? (
          <>
            <p className="queue-sum" data-testid="queue-sum">
              <strong>{n(due)}</strong>
              <span>{t(due === 1 ? "home.one" : "home.toLearn")}</span>
            </p>
            <button type="button" className="btn btn-primary" aria-keyshortcuts="Space" data-return-focus="study"
              data-testid={props.studyTestId} title={`${props.studyLabel} (Space)`} onClick={study}>
              {props.studyLabel}
              <kbd aria-hidden="true">Space</kbd>
            </button>
            <div className="queue-bar" aria-hidden="true">
              {queues.map(queue => counts[queue] > 0 && (
                <i key={queue} data-queue={queue} style={{ flexGrow: counts[queue] }} />
              ))}
            </div>
            <dl className="queue-totals">
              {queues.map(queue => (
                <div key={queue} data-queue={queue} data-zero={counts[queue] === 0 || undefined}>
                  <dt>{t(queueLabels[queue])}</dt>
                  <dd><strong>{n(counts[queue])}</strong></dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <div className="queue-clear" data-testid="queue-clear">
            <span className="queue-clear-mark" aria-hidden="true"><Icon name="check" size={20} /></span>
            <div>
              <p className="queue-clear-title">{t(limited || props.planCut ? "plan.finished" : "home.clear")}</p>
              {tomorrow !== null && (
                <p className="queue-clear-next">{tomorrow > 0 ? t("home.nextDue", { n: n(tomorrow) }) : t("home.nextNone")}</p>
              )}
            </div>
          </div>
        )}
      </div>
      {(limited > 0 || props.footer) && (
        <div className="study-foot">
          {limited > 0 && <p className="plan-status">{t("plan.limited", { n: n(limited) })}</p>}
          {props.footer}
        </div>
      )}
    </section>
  );
}

/** Decks with their three queue columns; the home page lists the roots, a deck page its subdecks. */
export function DeckTable(props: {
  title: ReactNode; label?: string; decks: DeckNode[]; empty?: string;
  onPlan(d: DeckNode): void; onRename(d: DeckNode): void; onExport(id: Id): void;
}) {
  const t = useT();
  return (
    <div className="deck-table" role="table" aria-label={props.label ?? t("decks.title")}>
      <div className="deck-row deck-header" role="row">
        <div role="columnheader" className="deck-name-col"><h2>{props.title}</h2></div>
        {queues.map(queue => (
          <span role="columnheader" className="num" key={queue} data-queue={queue}>
            {t(queueLabels[queue])}
          </span>
        ))}
        <span role="columnheader" className="deck-actions-col">
          <span className="sr-only">{t("common.more")}</span>
        </span>
      </div>
      {props.decks.length === 0 && props.empty && <p className="empty-line">{props.empty}</p>}
      {props.decks.map((d) => (
        <DeckRows key={d.id} deck={d} depth={0} onPlan={props.onPlan} onRename={props.onRename} onExport={props.onExport} />
      ))}
    </div>
  );
}

function DeckRows(props: { deck: DeckNode; depth: number; onPlan(d: DeckNode): void; onRename(d: DeckNode): void; onExport(id: Id): void }) {
  const { deck, depth } = props;
  const t = useT();
  const lang = useLang();
  const settings = useSettings();
  const key = String(deck.id);
  const collapsed = settings.collapsedDecks[key] ?? deck.collapsed;
  const hasKids = deck.children.length > 0;
  const n = (v: number) => v === 0
    ? <><span className="zero" aria-hidden="true">—</span><span className="sr-only">0</span></>
    : formatNumber(v, lang);
  const due = dueOf(deck);
  return (
    <>
      <div className={`deck-row ${due === 0 ? "deck-idle" : ""}`} role="row" data-testid="deck-row" data-deck={deck.name}>
        <span role="cell" className="deck-name-col" style={{ paddingInlineStart: `min(${depth} * var(--tree-indent), 25%)` }}>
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
          <a className="deck-link" href={routeHash({ name: "deck", deckId: deck.id })} title={deck.name}>
            {deck.shortName}
            {deck.kind === "filtered" && <span className="pill">{t("decks.filtered")}</span>}
          </a>
        </span>
        {queues.map(queue => (
          <span role="cell" className="num" key={queue}>
            <span className="queue-label">{t(queueLabels[queue])}</span>
            {n(deck.counts[queue])}
          </span>
        ))}
        <span role="cell" className="deck-actions-col">
          <Menu
            label={t("decks.actions", { name: deck.shortName })}
            trigger={<Icon name="more" />}
            items={[
              { label: t("decks.study"), onSelect: () => navigate({ name: "review", deckId: deck.id }) },
              { label: t("decks.browse"), onSelect: () => navigate({ name: "browse", deckId: deck.id, noteId: null }) },
              ...(deck.plan ? [{ label: opensDialog(t("plan.title")), onSelect: () => props.onPlan(deck) }] : []),
              { label: opensDialog(t("common.rename")), onSelect: () => props.onRename(deck) },
              { label: t("decks.export"), onSelect: () => props.onExport(deck.id) },
            ]}
          />
        </span>
      </div>
      {hasKids && !collapsed && deck.children.map((c) => <DeckRows key={c.id} {...props} deck={c} depth={depth + 1} />)}
    </>
  );
}

/** Agent cards waiting for review are not counted above; this says so and opens the review. */
function ReviewNotice() {
  const t = useT();
  const lang = useLang();
  const count = usePending().length;
  const keepAll = useKeepAll();
  if (!count) return null;
  return (
    <div className="ar-notice" data-testid="review-notice">
      <span className="top-review-count" aria-hidden="true">{formatNumber(count, lang)}</span>
      <span className="ar-notice-text">
        <strong>{t("agentReview.badgeTitle", { n: count })}</strong>
        <span>{t("agentReview.noticeHint")}</span>
      </span>
      <span className="ar-notice-acts">
        <button type="button" className="btn btn-quiet btn-small" onClick={() => void keepAll()} data-testid="notice-keep-all">
          {t("agentReview.keepAll")}
        </button>
        <a className="btn btn-ghost btn-small" href={routeHash({ name: "agent-review" })} data-testid="notice-open">
          {t("agentReview.open")}<Icon name="chevronRight" size={16} />
        </a>
      </span>
    </div>
  );
}
