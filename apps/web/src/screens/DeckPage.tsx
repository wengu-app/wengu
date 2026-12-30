/**
 * One deck: quiet summary of what is due and actions at the top, followed by subdecks and notes.
 * Opened from any deck on the home page; studying starts from here.
 */
import { useCallback, useEffect, useState } from "react";
import type { BrowseRow, DeckNode, Id } from "@wengu/core";

import { StudyPlan } from "./StudyPlan.tsx";
import { navigate, routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatNumber, noteSummary } from "../lib/format.ts";
import { opensDialog, useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { PageHead } from "../ui/PageHead.tsx";
import { DeckNameDialog } from "./DeckNameDialog.tsx";
import { DeckTable, dueOf, QueueSummary } from "./Decks.tsx";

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
  const [renaming, setRenaming] = useState<DeckNode | null>(null);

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

      <QueueSummary
        counts={deck.counts}
        done={deck.doneToday}
        empty={deck.totalItems === 0}
        limited={limited}
        deckId={deckId}
        studyLabel={t("deck.study")}
        studyTestId="deck-study"
        planCut={!!deck.plan && (deck.plan.newToday < deck.plan.newPerDay || deck.plan.reviewsToday < deck.plan.reviewsPerDay)}
        footer={
          <div className="study-foot-acts">
            {deck.plan && (
              <button type="button" className="deck-plan-link" onClick={() => setPlanning(deck)} data-testid="deck-plan">
                <Icon name="settings" size={15} />{opensDialog(t("plan.title"))} · {t("plan.summary", { n: deck.plan.newToday, r: deck.plan.reviewsToday })}
              </button>
            )}
            <button type="button" className="btn btn-quiet btn-small" onClick={() => openExport(deckId)}>
              <Icon name="export" size={15} />
              {t("decks.export")}
            </button>
          </div>
        }
      />

      {deck.children.length > 0 && (
        <section className="deck-section">
          <DeckTable
            title={<>{t("deck.subdecks")} <small>{n(deck.children.length)}</small></>}
            label={t("deck.subdecks")}
            decks={deck.children}
            onPlan={setPlanning}
            onRename={setRenaming}
            onExport={(id) => openExport(id)}
          />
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

      <DeckNameDialog
        state={renaming ? { kind: "rename", deck: renaming } : null}
        onClose={() => setRenaming(null)}
        onSubmit={async (name) => {
          if (!renaming) return;
          await db.renameDeck(renaming.id, name);
          setRenaming(null);
          await changed();
        }}
      />
      {deck.id !== 1 && (
        <>
          <section className="deck-danger">
            <button type="button" className="btn btn-quiet btn-danger" onClick={() => setConfirmDelete(true)} data-testid="delete-deck">
              <Icon name="trash" />
              {opensDialog(t("deck.delete"))}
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
