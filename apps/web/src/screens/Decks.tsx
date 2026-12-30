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
  const { db, version, changed, openExport } = useApp();
  const t = useT();
  const lang = useLang();
  const [tree, setTree] = useState<DeckNode[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [renaming, setRenaming] = useState<{ kind: "rename"; deck: DeckNode } | null>(null);

  // A failed refresh keeps the last tree; only a first load that fails shows the error.
  const load = useCallback(async () => {
    try {
      setTree(await db.deckTree());
      setFailed(false);
    } catch {
      setFailed(true);
    }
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
  const doneToday = roots.reduce((n, d) => n + d.doneToday, 0);
  const collectionEmpty = roots.every((d) => d.totalItems === 0);
  const planDecks = roots.filter((d) => d.plan);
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

  if (!tree) {
    if (!failed) return <div className="page" aria-busy="true" />;
    return (
      <div className="page page-home">
        <div className="overview-error" role="alert" data-testid="decks-error">
          {t("decks.loadError")}
          <button type="button" className="btn btn-ghost" onClick={() => void load()}>{t("common.retry")}</button>
        </div>
      </div>
    );
  }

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
        done={doneToday}
        empty={collectionEmpty}
        limited={limited}
        deckId={null}
        studyLabel={t("decks.studyAll")}
        testId="study-overview"
        labelledBy="today-title"
        footer={planDecks.length > 0 && !collectionEmpty ? <HomePlan decks={planDecks} onPlan={setPlanning} /> : undefined}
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
          onRename={(deck) => setRenaming({ kind: "rename", deck })}
          onExport={(id) => openExport(id)}
        />
        {import.meta.env.DEV && <Starter />}
      </section>

      <DeckNameDialog
        state={renaming}
        onClose={() => setRenaming(null)}
        onSubmit={async (name) => {
          if (!renaming) return;
          await db.renameDeck(renaming.deck.id, name);
          setRenaming(null);
          await changed();
        }}
      />
    </div>
  );
}

export type QueueCounts = { new: number; learning: number; review: number };

/**
 * Today's queue for every deck (home) or one deck: the total with the start action, its split across queues as a bar
 * and a legend, or a finished line with tomorrow's due count. Cards already done today close the bar as a gray
 * segment and the legend as a last item, only while some are done and some are left.
 */
export function QueueSummary(props: {
  counts: QueueCounts; limited: number; deckId: Id | null; studyLabel: string;
  /** Cards answered today that have left today's queue. */
  done: number;
  /** Today's plan was cut below the daily limits, so finishing it is not the same as finishing the deck. */
  planCut?: boolean;
  /** No cards at all (not even suspended ones): offer adding and importing instead of a finished day. */
  empty?: boolean;
  head?: ReactNode; footer?: ReactNode; testId?: string; labelledBy?: string; studyTestId?: string;
}) {
  const { db, version, openImport } = useApp();
  const t = useT();
  const lang = useLang();
  const n = (v: number) => formatNumber(v, lang);
  const { counts, limited, deckId } = props;
  const due = counts.new + counts.learning + counts.review;
  // Only once today is finished: how many reviews come due tomorrow.
  const [tomorrow, setTomorrow] = useState<number | null>(null);
  const finished = due === 0 && !props.empty;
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
        {props.empty && due === 0 ? (
          <div className="queue-empty" data-testid="queue-empty">
            <div>
              <p className="queue-clear-title">{t(deckId === null ? "home.emptyTitle" : "deck.emptyTitle")}</p>
              <p className="queue-clear-next">{t("home.emptyHint")}</p>
            </div>
            <div className="queue-empty-acts">
              <button type="button" className="btn btn-primary" onClick={() => navigate({ name: "make", deckId })}>
                <Icon name="plus" size={16} />{t("nav.make")}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => openImport()}>
                <Icon name="import" size={16} />{t("start.import")}
              </button>
            </div>
          </div>
        ) : due > 0 ? (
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
              {props.done > 0 && <i data-queue="done" style={{ flexGrow: props.done }} />}
            </div>
            <dl className="queue-totals">
              {queues.map(queue => (
                <div key={queue} data-queue={queue} data-zero={counts[queue] === 0 || undefined}>
                  <dt>{t(queueLabels[queue])}</dt>
                  <dd><strong>{n(counts[queue])}</strong></dd>
                </div>
              ))}
              {props.done > 0 && (
                <div data-queue="done" data-testid="queue-done">
                  <dt>{t("decks.done")}</dt>
                  <dd><strong>{n(props.done)}</strong></dd>
                </div>
              )}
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

/**
 * The home panel's way into daily limits: with one deck it opens that deck's plan and shows its limits, like the deck
 * page; with several it lists the top-level decks (subdecks keep their plan in the row menu and on their page).
 */
function HomePlan(props: { decks: DeckNode[]; onPlan(d: DeckNode): void }) {
  const t = useT();
  const { decks } = props;
  if (decks.length === 0) return null;
  const only = decks.length === 1 ? decks[0]! : null;
  return (
    <div className="study-foot-acts">
      {only ? (
        <button type="button" className="deck-plan-link" onClick={() => props.onPlan(only)} data-testid="home-plan">
          <Icon name="settings" size={15} />{opensDialog(t("plan.title"))} · {t("plan.summary", { n: only.plan!.newToday, r: only.plan!.reviewsToday })}
        </button>
      ) : (
        <Menu
          className="home-plan"
          align="start"
          label={t("plan.title")}
          trigger={<><Icon name="settings" size={15} /><span>{t("plan.title")}</span><Icon name="chevronDown" size={14} /></>}
          items={decks.map((d) => ({ label: opensDialog(d.shortName), onSelect: () => props.onPlan(d) }))}
        />
      )}
    </div>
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
  const n = (v: number) => v === 0 ? <span className="zero">0</span> : formatNumber(v, lang);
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
