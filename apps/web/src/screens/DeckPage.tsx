/**
 * One deck: quiet summary of what is due and actions at the top, followed by subdecks and notes.
 * Opened from any deck on the home page; studying starts from here.
 */
import { useCallback, useEffect, useState } from "react";
import type { BrowseRow, DeckNode, Id } from "@wengu/core";

import { StudyPlan } from "./StudyPlan.tsx";
import { navigate, routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatNumber, noteSummary } from "../lib/format.ts";
import { useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { deckColor } from "../lib/theme.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { PageHead } from "../ui/PageHead.tsx";
import { dueOf } from "./Decks.tsx";

/** How many notes the page lists before handing over to Browse. */
const SHOWN = 100;

function findDeck(tree: DeckNode[], id: Id): DeckNode | null {
  for (const d of tree) {
    if (d.id === id) return d;
    const hit = findDeck(d.children, id);
    if (hit) return hit;
  }
  return null;
}

function countSubdecks(deck: DeckNode): number {
  return deck.children.reduce((sum, c) => sum + 1 + countSubdecks(c), 0);
}

export function DeckPage({ deckId }: { deckId: Id }) {
  const { db, version, changed, toast, openExport } = useApp();
  const t = useT();
  const lang = useLang();
  const n = (v: number) => formatNumber(v, lang);
  const [deck, setDeck] = useState<DeckNode | null | undefined>(undefined);
  const [notes, setNotes] = useState<{ total: number; rows: BrowseRow[] } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const tree = await db.deckTree();
    const d = findDeck(tree, deckId);
    setDeck(d);
    if (!d) return;
    const page = await db.search({ deckId, limit: SHOWN }).catch(() => null);
    setNotes(page ? { total: page.total, rows: page.rows } : { total: 0, rows: [] });
  }, [db, deckId]);

  useEffect(() => {
    void load();
    // Counts change at the day rollover and when learning cards come due, as on the home page.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load, version]);

  const [planning, setPlanning] = useState<DeckNode | null>(null);
  usePageScroll(notes !== null);
  const limited = deck?.limitedReviews ?? 0;
  const due = deck ? dueOf(deck) : 0;

  // Space studies this deck, like the home page's Space for all decks.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || due === 0) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.tagName === "BUTTON" || tgt.tagName === "A" || tgt.isContentEditable)) return;
      if (document.querySelector("dialog[open], .select-pop")) return;
      e.preventDefault();
      navigate({ name: "review", deckId });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [due, deckId]);

  if (deck === undefined) return <div className="page" aria-busy="true" />;
  if (deck === null)
    return (
      <div className="page page-deck">
        <PageHead title={t("decks.title")} />
        <p className="empty-line">{t("deck.notFound")}</p>
      </div>
    );

  const parents = deck.name.split("::").slice(0, -1);
  const minutes = Math.max(1, Math.round((deck.counts.new * 25 + deck.counts.learning * 10 + deck.counts.review * 9) / 60));
  const subdeckCount = countSubdecks(deck);
  const deletePrompt =
    deck.kind === "filtered"
      ? t("deck.deleteConfirmFiltered", { name: deck.name })
      : subdeckCount > 0
        ? t("deck.deleteConfirmSubdecks", { name: deck.name, subdecks: n(subdeckCount), cards: n(deck.totalItems) })
        : deck.totalItems > 0
          ? t("deck.deleteConfirmCards", { name: deck.name, cards: n(deck.totalItems) })
          : t("deck.deleteConfirmEmpty", { name: deck.name });

  const onDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const label = deck.shortName;
      await db.deleteDeck(deck.id);
      setConfirmDelete(false);
      await changed();
      navigate({ name: "decks" }, true);
      toast(t("deck.deleted", { name: label }), {
        label: t("common.undo"),
        run: async () => {
          await db.undo();
          await changed();
        },
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page page-deck" data-testid="deck-page">
      {planning && <StudyPlan deck={planning} close={() => setPlanning(null)} />}
      <PageHead
        title={deck.shortName}
        sub={[
          ...(parents.length ? [parents.join(" / ")] : []),
          t("decks.cards", { n: n(deck.totalItems) }),
          ...(deck.children.length ? [t("home.subdecks", { n: n(deck.children.length) })] : []),
        ].join(" · ")}
      />

      <section className={`blk deck-summary ${due ? "" : "is-clear"}`}>
        <div className="deck-summary-left">
          <p className="hero-num">
            <b>{n(due)}</b>
            <span>{due ? t(due === 1 ? "home.one" : "home.toLearn") : t(limited ? "plan.left" : "home.doneSub")}</span>
            {due > 0 && <span className="estimate">{t("home.estimate", { min: n(minutes) })}</span>}
          </p>
          {limited > 0 && <p className="plan-status">{t("plan.limited", { n: n(limited) })}</p>}
          <p className="hero-breakdown">
            <span className={deck.counts.new ? "" : "is-zero"}>
              {t("decks.new")} <b className="mono">{n(deck.counts.new)}</b>
            </span>
            <span className={deck.counts.learning ? "" : "is-zero"}>
              {t("decks.learning")} <b className="mono">{n(deck.counts.learning)}</b>
            </span>
            <span className={deck.counts.review ? "" : "is-zero"}>
              {t("decks.review")} <b className="mono">{n(deck.counts.review)}</b>
            </span>
          </p>
          {deck.plan && (
            <button type="button" className="deck-plan-link" onClick={() => setPlanning(deck)} data-testid="deck-plan">
              <Icon name="settings" size={15} />{t("plan.title")} · {t("plan.summary", { n: deck.plan.newToday, r: deck.plan.reviewsToday })}
            </button>
          )}
        </div>
        <div className="deck-acts">
          <button type="button" className="btn btn-primary" onClick={() => navigate({ name: "review", deckId })} disabled={due === 0} aria-keyshortcuts="Space" data-return-focus="study" data-testid="deck-study">
            {t("deck.study")}
            <kbd aria-hidden="true">Space</kbd>
          </button>
          {deck.kind === "normal" && (
            <a className="btn btn-ghost" aria-keyshortcuts="A" href={routeHash({ name: "make", deckId })}>
              <Icon name="plus" />
              {t("deck.make")} <kbd aria-hidden="true">A</kbd>
            </a>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => openExport(deckId)}>
            <Icon name="export" />
            {t("nav.export")}
          </button>
        </div>
      </section>

      {deck.children.length > 0 && (
        <section className="blk deck-sub">
          <header className="blk-head">
            <h2>
              {t("deck.subdecks")} <small>{n(deck.children.length)}</small>
            </h2>
          </header>
          <ul className="deck-subs">
            {deck.children.map((c) => (
              <li key={c.id}>
                <a className="deck-subrow" href={routeHash({ name: "deck", deckId: c.id })}>
                  <i style={{ background: deckColor(c.name)[0] }} />
                  <span className="deck-subname">{c.shortName}</span>
                  <span className="deck-subcards">{t("decks.cards", { n: n(c.totalItems) })}</span>
                  <span className={`num-inline c-new ${c.counts.new ? "" : "is-zero"}`}>{n(c.counts.new)}</span>
                  <span className={`num-inline c-learn ${c.counts.learning ? "" : "is-zero"}`}>{n(c.counts.learning)}</span>
                  <span className={`num-inline c-review ${c.counts.review ? "" : "is-zero"}`}>{n(c.counts.review)}</span>
                  <Icon name="chevronRight" size={15} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="blk deck-notes">
        <header className="blk-head">
          <h2>
            {t("deck.notes")} {notes && <small>{n(notes.total)}</small>}
          </h2>
          <a className="blk-more" href={routeHash({ name: "browse", deckId, noteId: null })}>
            {t("decks.browse")} <Icon name="chevronRight" size={14} />
          </a>
        </header>
        {notes && notes.rows.length === 0 && <p className="empty-line">{t("deck.noNotes")}</p>}
        {notes && notes.rows.length > 0 && (
          <ul className="deck-list" data-testid="deck-notes">
            {notes.rows.map((r) => (
              <li key={r.id}>
                <a className={`brow deck-note-row ${r.suspended ? "is-suspended" : ""}`} href={routeHash({ name: "browse", deckId, noteId: r.id })}>
                  <span className="brow-main">{noteSummary(r.sortField)}</span>
                  <span className="brow-sub">
                    <span className="brow-nt">{r.noteTypeName}</span>
                    {r.tags.slice(0, 3).map((tg) => (
                      <span key={tg} className="brow-tag">
                        #{tg}
                      </span>
                    ))}
                  </span>
                  <span className="brow-states">
                    {r.suspended && <span className="badge badge-muted">{t("status.suspended")}</span>}
                    {r.states.map((s) => (
                      <span key={s} className={`state-dot state-${s}`} title={t(`state.${s}` as MessageKey)} />
                    ))}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {notes && notes.total > notes.rows.length && (
          <a className="deck-all" href={routeHash({ name: "browse", deckId, noteId: null })}>
            {t("deck.showAll", { n: n(notes.total) })}
          </a>
        )}
      </section>

      {deck.id !== 1 && (
        <>
          <section className="deck-danger">
            <button type="button" className="btn btn-quiet btn-danger" onClick={() => setConfirmDelete(true)} data-testid="delete-deck">
              <Icon name="trash" />
              {t("deck.delete")}
            </button>
          </section>
          <Dialog
            open={confirmDelete}
            title={t("deck.delete")}
            onClose={() => setConfirmDelete(false)}
            locked={deleting}
            width="sm"
            footer={
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)} disabled={deleting} autoFocus>
                  {t("common.cancel")}
                </button>
                <button type="button" className="btn btn-danger-solid" data-testid="confirm-delete-deck" onClick={onDelete} disabled={deleting}>
                  {t("common.delete")}
                </button>
              </>
            }
          >
            <p>{deletePrompt}</p>
          </Dialog>
        </>
      )}
    </div>
  );
}
