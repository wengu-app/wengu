/**
 * Picking the notes that local agents added (Settings → Agents → pick first, "挑卡"): one card at a time, keep or
 * discard, or keep everything left. Keeping unsuspends the note's cards; discarding deletes the note. The last
 * decision can be undone. Decks the agent created already exist and are left alone.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Id, KnowledgePointDetail } from "@wengu/core";

import { keepNotes, removePending, restorePending, unkeepNotes, usePending, type KeptNotes, type PendingNote } from "../lib/agentReview.ts";
import { navigate, routeHash, useApp, usePageScroll } from "../lib/app.tsx";
import { formatNumber } from "../lib/format.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { Icon } from "../ui/Icon.tsx";
import { PageHead } from "../ui/PageHead.tsx";
import { Preview } from "./Editor.tsx";

type Decision = ({ kind: "accept" } & KeptNotes) | { kind: "reject"; notes: PendingNote[] };

export function AgentReview() {
  usePageScroll(true);
  const { db, changed, toast } = useApp();
  const t = useT();
  const lang = useLang();
  const n = (v: number) => formatNumber(v, lang);
  const pending = usePending();
  const current = pending[0];
  const [detail, setDetail] = useState<KnowledgePointDetail | null>(null);
  const [history, setHistory] = useState<Decision[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Load the note in front; drop it if it no longer waits (deleted, or accepted elsewhere).
  useEffect(() => {
    setDetail(null);
    if (!current) return;
    let cancelled = false;
    void (async () => {
      const kp = await db.getKnowledgePoint(current.id);
      if (cancelled) return;
      if (!kp || !kp.items.some((it) => it.status === "suspended")) removePending([current.id]);
      else setDetail(kp);
    })();
    return () => {
      cancelled = true;
    };
  }, [db, current]);

  const run = useCallback(
    async (step: () => Promise<void>) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        await step();
        await changed();
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [changed, toast],
  );

  const accept = () =>
    run(async () => {
      if (!current || !detail || detail.id !== current.id) return;
      const kept = await keepNotes(db, [current]);
      setHistory((h) => [...h, { kind: "accept", ...kept }]);
    });

  const reject = () =>
    run(async () => {
      if (!current || !detail || detail.id !== current.id) return;
      await db.deleteKnowledgePoints([current.id]);
      removePending([current.id]);
      setHistory((h) => [...h, { kind: "reject", notes: [current] }]);
    });

  const acceptAll = () =>
    run(async () => {
      const kept = await keepNotes(db, [...pending]);
      setHistory((h) => [...h, { kind: "accept", ...kept }]);
    });

  const undo = () =>
    run(async () => {
      const last = history[history.length - 1];
      if (!last) return;
      if (last.kind === "accept") {
        await unkeepNotes(db, last);
        setHistory((h) => h.slice(0, -1));
        return;
      } else {
        // The deletion must still be the latest change, or undo would revert something else.
        if ((await db.undoInfo())?.code !== "delete" || !(await db.undo())) {
          toast(t("agentReview.undoFailed"));
          setHistory((h) => h.slice(0, -1));
          return;
        }
      }
      for (const note of [...last.notes].reverse()) restorePending(note);
      setHistory((h) => h.slice(0, -1));
    });

  const actions = useRef({ accept, reject, undo });
  actions.current = { accept, reject, undo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.repeat) return;
      const tgt = e.target as HTMLElement | null;
      if (document.querySelector("dialog[open], .select-pop, .menu-list") || e.defaultPrevented) return;
      if (tgt?.matches("input, textarea, select") || tgt?.isContentEditable) return;
      const key = e.key.toLowerCase();
      // Enter on a focused button or link activates that control instead.
      if (key === "arrowright" || (key === "enter" && !tgt?.closest("button, a"))) {
        e.preventDefault();
        void actions.current.accept();
      } else if (key === "arrowleft" || key === "x") {
        e.preventDefault();
        void actions.current.reject();
      } else if (key === "z") {
        e.preventDefault();
        void actions.current.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const accepted = history.reduce((s, d) => s + (d.kind === "accept" ? d.notes.length : 0), 0);
  const rejected = history.reduce((s, d) => s + (d.kind === "reject" ? d.notes.length : 0), 0);
  const total = accepted + rejected + pending.length;
  const position = accepted + rejected + 1;
  const item = detail?.items[0];

  const undoButton = (
    <button type="button" className="btn btn-quiet btn-small" disabled={!history.length || busy} onClick={() => void undo()}
      aria-keyshortcuts="Z" data-testid="review-undo">
      <Icon name="undo" size={16} /> {t("common.undo")} <kbd aria-hidden="true">Z</kbd>
    </button>
  );

  return (
    <div className="page page-agent-review" data-testid="agent-review">
      <PageHead
        title={t("agentReview.title")}
        sub={current ? t("agentReview.sub") : undefined}
        actions={pending.length > 1 && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void acceptAll()} data-testid="review-accept-all">
            <Icon name="check" size={16} /> {t("agentReview.acceptAll", { n: n(pending.length) })}
          </button>
        )}
      />

      {current ? (
        <section className="ar-panel" aria-busy={!detail || undefined}>
          <div className="ar-progress">
            <span className="ar-count" data-testid="review-position">{t("agentReview.position", { i: n(position), n: n(total) })}</span>
            <span className="ar-bar" aria-hidden="true"><i style={{ width: `${((position - 1) / total) * 100}%` }} /></span>
          </div>
          <p className="ar-source">
            <span className="ar-deck"><Icon name="decks" size={14} /> {detail ? (detail.deckNames[item?.deckId ?? -1] ?? current.deck) : current.deck}</span>
            <span>{current.agent}</span>
            {detail && <span>{detail.noteType.name}</span>}
            {detail && detail.items.length > 1 && <span>{t("agentReview.cards", { n: n(detail.items.length) })}</span>}
          </p>
          {detail && item ? (
            <Preview key={detail.id} detail={detail} item={item} initialSide="answer" className="ar-preview" />
          ) : (
            <div className="ar-preview ar-loading" />
          )}
          <div className="ar-actions">
            {undoButton}
            <a className="btn btn-quiet btn-small" href={routeHash({ name: "browse", deckId: null, noteId: current.id })} data-testid="review-edit">
              <Icon name="edit" size={16} /> {t("agentReview.edit")}
            </a>
            <span className="ar-gap" />
            <button type="button" className="btn btn-ghost btn-lg ar-reject" disabled={!detail || busy} onClick={() => void reject()}
              aria-keyshortcuts="ArrowLeft X" title={t("agentReview.rejectHint")} data-testid="review-reject">
              <Icon name="close" size={16} /> {t("agentReview.reject")} <kbd aria-hidden="true">←</kbd>
            </button>
            <button type="button" className="btn btn-primary btn-lg ar-accept" disabled={!detail || busy} onClick={() => void accept()}
              aria-keyshortcuts="ArrowRight Enter" data-testid="review-accept">
              <Icon name="check" size={16} /> {t("agentReview.accept")} <kbd aria-hidden="true">→</kbd>
            </button>
          </div>
        </section>
      ) : (
        <section className="ar-panel ar-finished" data-testid="review-finished">
          <div className="queue-clear">
            <span className="queue-clear-mark" aria-hidden="true"><Icon name="check" size={20} /></span>
            <div>
              <p className="queue-clear-title">{t(history.length ? "agentReview.done" : "agentReview.empty")}</p>
              <p className="queue-clear-next">
                {history.length ? t("agentReview.summary", { a: n(accepted), r: n(rejected) }) : t("agentReview.emptyHint")}
              </p>
            </div>
          </div>
          <div className="ar-actions">
            {history.length > 0 && undoButton}
            <span className="ar-gap" />
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: "decks" })}>{t("agentReview.home")}</button>
          </div>
        </section>
      )}
    </div>
  );
}
