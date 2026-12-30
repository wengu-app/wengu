import { DesktopUpdate } from "../ui/DesktopUpdate.tsx";
import { macDesktop, useMacAction } from "../lib/desktop.ts";
import { reviewChatBridge } from "../lib/browserChat.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Interaction, KnowledgePoint, Presentation, QueueCounts, Rating, RatingName, ReviewCard, Stats, StudyState, VisualPresentation } from "@wengu/core";
import type { ShortcutKey } from "@wengu/runtime";

import { CardFrame } from "../card/CardFrame.tsx";
import {preloadVisual} from "../card/visualLibs.ts";
import { Poster, VisualCard } from "../card/VisualCard.tsx";
import type { FrameController } from "../card/frameController.ts";
import { ankiTemplateOf, frameCard, prepareFor, visualForItem, visualOf } from "../card/prepare.ts";
import type { FrameKey } from "../frame/protocol.ts";
import { backLabel, navigate, useApp } from "../lib/app.tsx";
import type { PreparedCard } from "../lib/cardPrep.ts";
import type { ChatEditAction, ChatEditResult } from "../lib/chatFields.ts";
import { formatDuration, formatNumber, formatTime } from "../lib/format.ts";
import { synchronize } from "../lib/sync.ts";
import { opensDialog, undoLabelText, useLang, useT, type MessageKey } from "../lib/i18n.ts";
import { AudioPlayer } from "../lib/media.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { compareAnswer } from "../lib/typeans.ts";
import { modKey, ShortcutsDialog } from "../ui/Shortcuts.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Menu } from "../ui/Menu.tsx";
import { dueOf, visibleRoots } from "./Decks.tsx";
import { EditNoteDialog } from "./Editor.tsx";
import { CardInfo } from "./CardInfo.tsx";
import { ReviewChat } from "./ReviewChat.tsx";

const RATINGS: { rating: Rating; name: RatingName; key: MessageKey }[] = [
  { rating: 1, name: "again", key: "review.again" },
  { rating: 2, name: "hard", key: "review.hard" },
  { rating: 3, name: "good", key: "review.good" },
  { rating: 4, name: "easy", key: "review.easy" },
];

type View =
  | { kind: "loading" }
  | {
      kind: "card";
      cardKey: number;
      card: ReviewCard;
      prepared: PreparedCard | null;
      visual: VisualPresentation | null;
      textFallback: boolean;
      side: "question" | "answer";
      counts: QueueCounts;
      undoLabel: string | null;
    }
  | { kind: "done"; limitedReviews: number; counts: QueueCounts; nextLearningDueAt: number | null; undoLabel: string | null; stats: Stats | null; otherDue: number | null }
  | { kind: "error"; message: string };

const SHORTCUT_KEY_MAP: Partial<Record<ShortcutKey, string>> = {
  Space: " ",
  Enter: "Enter",
  Digit1: "1",
  Digit2: "2",
  Digit3: "3",
  Digit4: "4",
  KeyR: "r",
  KeyE: "e",
  KeyZ: "z",
};

function shortcutToFrameKey(code: ShortcutKey): FrameKey | null {
  const key = SHORTCUT_KEY_MAP[code];
  return key ? { key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false } : null;
}

function queueOf(card: ReviewCard): keyof QueueCounts {
  const s = card.item.state;
  return s === "new" ? "new" : s === "review" ? "review" : "learning";
}

export function Review({ deckId, onExit }: { deckId: number | null; onExit(): void }) {
  const app = useApp();
  const { db, media } = app;
  const settings = useSettings();
  const t = useT();
  const lang = useLang();
  const [view, setView] = useState<View>({ kind: "loading" });
  const [answered, setAnswered] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [chat, setChat] = useState<{ cardKey: number; open: boolean } | null>(null);
  const chatBridge = settings.chatEnabled && reviewChatBridge;
  const chatForCard = view.kind === "card" && chat?.cardKey === view.cardKey;
  const chatOpen = view.kind === "card" && !!chat?.open && !!chatBridge;
  const closeChat = useCallback(() => {
    const v = viewRef.current;
    if (v.kind !== "card") return;
    setChat({ cardKey: v.cardKey, open: false });
    if (v.side === "question") ctl.current?.focusType();
  }, []);
  const [helpOpen, setHelpOpen] = useState(false);
  const [ctlReady, setCtlReady] = useState(false);

  const ctl = useRef<FrameController | null>(null);
  const attempt=useRef<{seed:string;result?:Interaction}>({seed:""});
  const cardKeySeq = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  const busy = useRef(false);
  const typed = useRef("");
  const shownAt = useRef(0);
  const history = useRef<ReviewCard[]>([]);
  const pendingLatency = useRef<{ seq: number; t0: number; kind: "text" | "visual" } | null>(null);
  const audio = useMemo(() => new AudioPlayer(media), [media]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const appRef = useRef(app);
  appRef.current = app;

  useEffect(() => () => audio.stop(), [audio]);

  /** Shows a card on the frame (or interactive visual sandbox). `t0`: when the user rated the previous card. */
  const showCard = useCallback(
    async (
      card: ReviewCard,
      counts: QueueCounts,
      undoLabel: string | null,
      side: "question" | "answer" = "question",
      t0?: number,
      textFallback = false,
      keepCardKey?: number,
      restoreSeed?: string,
    ) => {
      const c = ctl.current;
      const visual = visualOf(card);
      if(visual&&keepCardKey===undefined)attempt.current={seed:restoreSeed ?? crypto.randomUUID()};
      const tpl = ankiTemplateOf(card);
      if (!visual && (!c || !tpl)) {
        setView({ kind: "error", message: `unsupported presentation: ${card.presentation.kind}` });
        return;
      }
      typed.current = "";
      audio.stop();
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".review-bar")) {
        document.activeElement.blur();
      }
      const useVisual = Boolean(visual && !textFallback);
      if (useVisual) {
        c?.clear();
        const stage = document.querySelector<HTMLElement>(".review-stage");
        if (stage) delete stage.dataset.shownSide;
        pendingLatency.current = t0 !== undefined ? { seq: 0, t0, kind: "visual" } : null;
        shownAt.current = performance.now();
        setView({
          kind: "card",
          cardKey: keepCardKey ?? ++cardKeySeq.current,
          card,
          prepared: null,
          visual,
          textFallback: false,
          side,
          counts,
          undoLabel,
        });
        return;
      }
      if (!c || !tpl) {
        setView({ kind: "error", message: `unsupported presentation: ${card.presentation.kind}` });
        return;
      }
      const prepared = prepareFor(appRef.current, t, tpl, card.knowledgePoint.noteTypeId, card.knowledgePoint.fields, card.item.ord);
      const files = prepared.media.length ? await media.get(prepared.media) : {};
      const seq = await c.show(frameCard(prepared, files, side));
      if (t0 !== undefined) pendingLatency.current = { seq, t0, kind: "text" };
      shownAt.current = performance.now();
      setView({
        kind: "card",
        cardKey: keepCardKey ?? ++cardKeySeq.current,
        card,
        prepared,
        visual,
        textFallback: Boolean(visual && textFallback),
        side,
        counts,
        undoLabel,
      });
      if (settingsRef.current.autoplay) void audio.play(side === "question" ? prepared.questionAv : prepared.answerAv);
    },
    [media, audio, t],
  );

  const showState = useCallback(
    async (s: StudyState, t0?: number) => {
      const upcoming=s.upNext&&visualOf(s.upNext);
      if(upcoming)preloadVisual(db,upcoming);
      if (s.card) {
        await showCard(s.card, s.counts, s.undoLabel, "question", t0);
        return;
      }
      ctl.current?.clear();
      audio.stop();
      setView({ kind: "done", limitedReviews: s.limitedReviews, counts: s.counts, nextLearningDueAt: s.nextLearningDueAt, undoLabel: s.undoLabel, stats: null, otherDue: null });
      const [stats, tree] = await Promise.all([
        db.stats(deckId === null ? { days: 1 } : { days: 1, deckId }).catch(() => null),
        deckId === null ? [] : db.deckTree().catch(() => []),
      ]);
      const otherDue = visibleRoots(tree).reduce((sum, deck) => sum + dueOf(deck), 0);
      setView((v) => (v.kind === "done" ? { ...v, stats, otherDue } : v));
    },
    [showCard, audio, db, deckId],
  );

  const load = useCallback(async () => {
    try {
      await showState(await db.study(deckId));
    } catch (e) {
      setView({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, [db, deckId, showState]);

  useEffect(() => {
    if (ctlReady) void load();
  }, [ctlReady, load]);

  // MathJax is large: load it into the frame when the reviewer is idle, so the first math card is not slow.
  useEffect(() => {
    if (!ctlReady) return;
    const id = setTimeout(() => void ctl.current?.preloadMath(), 400);
    return () => clearTimeout(id);
  }, [ctlReady]);

  // Done, but learning cards come back later today: pick them up when they are due.
  useEffect(() => {
    if (view.kind !== "done" || view.nextLearningDueAt === null) return;
    const ms = Math.max(1000, view.nextLearningDueAt - Date.now() + 500);
    const id = setTimeout(() => void load(), Math.min(ms, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [view, load]);

  // ---------------------------------------------------------------------------------------- actions

  const reveal = useCallback(() => {
    if (macDesktop && document.querySelector(".menu-list, .select-pop")) return;
    const v = viewRef.current;
    if (v.kind !== "card" || v.side !== "question") return;
    if (v.visual && !v.textFallback) {
      setView({ ...v, side: "answer" });
      const stage = document.querySelector<HTMLElement>(".review-stage");
      if (stage) stage.dataset.shownSide = "answer";
      return;
    }
    if (!ctl.current || !v.prepared) return;
    const p = v.prepared;
    const compare = p.typeSpec && p.expected !== null ? compareAnswer(typed.current, p.expected, p.typeSpec.nc).html : null;
    ctl.current.reveal(compare);
    setView({ ...v, side: "answer" });
    if (settingsRef.current.autoplay) void audio.play(p.answerAv);
  }, [audio]);

  const toggleTextFallback = useCallback(async () => {
    const v = viewRef.current;
    if (v.kind !== "card" || !v.visual) return;
    const nextFallback = !v.textFallback;
    if (nextFallback) {
      const tpl = ankiTemplateOf(v.card);
      const c = ctl.current;
      if (!tpl || !c) return;
      const prepared =
        v.prepared ??
        prepareFor(appRef.current, t, tpl, v.card.knowledgePoint.noteTypeId, v.card.knowledgePoint.fields, v.card.item.ord);
      const files = prepared.media.length ? await media.get(prepared.media) : {};
      typed.current = "";
      audio.stop();
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".review-bar")) {
        document.activeElement.blur();
      }
      await c.show(frameCard(prepared, files, v.side));
      setView((cur) =>
        cur.kind === "card" && cur.cardKey === v.cardKey
          ? { ...cur, prepared, textFallback: true }
          : cur,
      );
      return;
    }
    ctl.current?.clear();
    const stage = document.querySelector<HTMLElement>(".review-stage");
    if (stage) delete stage.dataset.shownSide;
    setView((cur) =>
      cur.kind === "card" && cur.cardKey === v.cardKey
        ? { ...cur, textFallback: false }
        : cur,
    );
  }, [media, audio, t]);

  const rate = useCallback(
    async (rating: Rating,automatic=false) => {
      const v = viewRef.current;
      if (v.kind !== "card" || (!automatic && v.side !== "answer") || busy.current) return;
      busy.current = true;
      const t0 = performance.now();
      try {
        const takenMs = Math.round(t0 - shownAt.current);
        history.current.push(v.card);
        if (history.current.length > 50) history.current.shift();
        const {seed,result}=attempt.current;
        const interaction=v.visual&&result?{...result,seed,autoRate:automatic,workId:v.visual.workId,bundleId:v.visual.bundleId}:undefined;
        const next = await db.answer({ itemId: v.card.item.id, rating, takenMs, deckId,interaction });
        window.__wenguPerf?.answerRpc.push(performance.now() - t0);
        setAnswered((n) => n + 1);
        await showState(next, t0);
        if(automatic){
          const step=next.undoStepId;
          const revert = async (manual: boolean) => {
            if (busy.current || step == null) return;
            busy.current = true;
            try {
              const restored = await db.undo({ expectedStepId: step, deckId });
              if (!restored) return;
              history.current.pop();
              setAnswered(n => Math.max(0, n - 1));
              const { counts, undoLabel } = restored.state;
              await showCard(v.card, counts, undoLabel, manual ? "answer" : "question", undefined, manual, undefined, seed);
              if (manual) attempt.current.result = result;
              void synchronize(db, appRef.current.changed);
            } catch (e) {
              appRef.current.toast(e instanceof Error ? e.message : String(e));
            } finally {
              busy.current = false;
            }
          };
          appRef.current.toast(lang==="zh"?(rating===3?"回答正确 · 已自动评为「良好」":"回答错误 · 已自动评为「重来」"):(rating===3?"Correct · Rated Good":"Incorrect · Rated Again"),
            {label:t("common.undo"),run:()=>void revert(false)},
            {label:lang==="zh"?"手动改判":"Rate manually",run:()=>void revert(true)});
        }
        void synchronize(db, appRef.current.changed);
      } catch (e) {
        setView({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      } finally {
        busy.current = false;
      }
    },
    [db, deckId, showState, showCard, lang, t],
  );

  const undo = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await db.undo();
      if (r) void synchronize(db, appRef.current.changed);
      if (!r) {
        app.toast(t("review.nothingToUndo"));
        return;
      }
      app.toast(t("review.undone", { label: undoLabelText(r.label, t) }));
      const s = await db.study(deckId);
      const prev = history.current[history.current.length - 1];
      if (r.label.startsWith("Answer") && prev && r.itemIds.includes(prev.item.id)) {
        // Show the card that was just answered again (study() would pick whatever is first in the queue).
        history.current.pop();
        const schedule = await db.explain(prev.item.id);
        setAnswered((n) => Math.max(0, n - 1));
        await showCard({ ...prev, schedule }, s.counts, s.undoLabel);
      } else {
        await showState(s);
      }
    } finally {
      busy.current = false;
    }
  }, [db, deckId, app, t, showCard, showState]);

  const act = useCallback(
    async (kind: "suspend" | "bury") => {
      const v = viewRef.current;
      if (v.kind !== "card" || busy.current) return;
      busy.current = true;
      try {
        const id = v.card.item.id;
        if (kind === "suspend") await db.setSuspended([id], true);
        else await db.bury([id]);
        app.toast(t(kind === "suspend" ? "review.suspended" : "review.buried"), { label: t("common.undo"), run: () => void undo() });
        await showState(await db.study(deckId));
      } finally {
        busy.current = false;
      }
    },
    [db, deckId, app, t, showState, undo],
  );

  const setFlag = useCallback(
    async (flag: number) => {
      const v = viewRef.current;
      if (v.kind !== "card") return;
      const next = v.card.item.flag === flag ? 0 : flag;
      await db.setFlag([v.card.item.id], next);
      const cur = viewRef.current;
      if (cur.kind === "card" && cur.card.item.id === v.card.item.id) {
        setView({ ...cur, card: { ...cur.card, item: { ...cur.card.item, flag: next } }, undoLabel: "Flag" });
      }
      app.toast(t(next ? "review.flagged" : "review.unflagged"));
    },
    [db, app, t],
  );

  const replay = useCallback(() => {
    const v = viewRef.current;
    if (v.kind !== "card" || !v.prepared) return;
    void audio.play(v.side === "question" ? v.prepared.questionAv : v.prepared.answerAv);
  }, [audio]);

  const afterEdit = useCallback(async (keepChat = false, undoLabel: string | null = "Edit") => {
    const v = viewRef.current;
    setEditing(null);
    if (v.kind !== "card") return;
    const [rendered, kp, visuals] = await Promise.all([
      db.renderItem(v.card.item.id),
      db.getKnowledgePoint(v.card.knowledgePoint.id),
      db.listVisualCards(v.card.knowledgePoint.id),
    ]);
    media.invalidate();
    if (!kp) return void load();
    const visual = visualForItem(visuals, v.card.item.ord);
    const presentation: Presentation = visual ?? rendered;
    const presentations: Presentation[] = visual ? [visual, rendered] : [rendered];
    const card: ReviewCard = {
      ...v.card,
      presentation,
      presentations,
      knowledgePoint: { ...v.card.knowledgePoint, fields: kp.fields, tags: kp.tags, modifiedAt: kp.modifiedAt },
    };
    await showCard(card, v.counts, undoLabel, v.side, undefined, v.textFallback, keepChat ? v.cardKey : undefined);
  }, [db, media, showCard, load]);

  // Only an explicit click in the current review can commit a proposed replacement.
  async function changeChatCard(base: KnowledgePoint, action: ChatEditAction): Promise<ChatEditResult> {
    const v = viewRef.current;
    if (busy.current || v.kind !== "card" || v.card.knowledgePoint !== base) return { error: t("chat.editStale") };
    if (app.drafts.notes.has(base.id)) return { error: t("chat.editDraft") };
    busy.current = true;
    try {
      if ("undoStepId" in action) {
        const result = await db.undo({ expectedStepId: action.undoStepId, deckId });
        if (!result) return { error: t("chat.undoStale") };
        await Promise.all([app.changed(), afterEdit(true, result.state.undoLabel)]);
        return { undoStepId: null };
      }
      const { id, guid, noteTypeId } = base;
      const { undoStepId } = await db.updateKnowledgePoint({ id, fields: action.fields, expected: { guid, noteTypeId, fields: base.fields } });
      await Promise.all([app.changed(), afterEdit(true)]);
      return { undoStepId };
    } catch (error) {
      return { error: t(error instanceof Error && error.message.includes("Note changed since preview") ? "chat.editStale" : "chat.editFailed") };
    } finally {
      busy.current = false;
    }
  }

  // ---------------------------------------------------------------------------------------- keyboard

  const onKey = useCallback(
    (e: FrameKey, inFrameInput = false): boolean => {
      const v = viewRef.current;
      const k = e.key;
      const mod = e.ctrlKey || e.metaKey;
      if (macDesktop && document.querySelector(".menu-list, .select-pop")) return false;
      if (mod && !e.altKey && /^[1-7]$/.test(k)) return void setFlag(Number(k)), true;
      if (mod && (k === "z" || k === "Z") && (!macDesktop || (e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey))) return void undo(), true;
      if (mod || e.altKey) return false;
      if (inFrameInput && k !== "Enter" && k !== "Escape") return false;
      switch (k) {
        case " ":
        case "Enter":
          if (v.kind === "card" && v.side === "question") reveal();
          else if (v.kind === "card" && v.side === "answer" && !inFrameInput) void rate(3);
          return true;
        case "1":
        case "2":
        case "3":
        case "4":
          void rate(Number(k) as Rating);
          return true;
        case "z":
          void undo();
          return true;
        case "e":
          if (v.kind === "card") setEditing(v.card.knowledgePoint.id);
          return true;
        case "@":
          void act("suspend");
          return true;
        case "-":
          void act("bury");
          return true;
        case "r":
        case "F5":
          replay();
          return true;
        case "i":
          if (v.kind === "card") setInfoOpen(true);
          return true;
        case "c":
          if (!chatBridge || v.kind !== "card") return false;
          if (chatOpen) closeChat();
          else setChat({ cardKey: v.cardKey, open: true });
          return true;
        case "?":
          setHelpOpen(true);
          return true;
        case "Escape":
          if (chatOpen) closeChat();
          else onExit();
          return true;
      }
      return false;
    },
    [reveal, rate, undo, act, replay, setFlag, onExit, chatBridge, chatOpen, closeChat],
  );
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.tagName === "SELECT" || tgt.isContentEditable)) return;
      if ((e.key === " " || e.key === "Enter") && tgt?.tagName === "BUTTON") return;
      if (onKeyRef.current(e)) e.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const onController = useCallback((c: FrameController | null) => {
    ctl.current = c;
    setCtlReady(!!c);
    if (!c) return;
    c.events = {
      onShown(seq, side) {
        const p = pendingLatency.current;
        if (p && p.seq === seq && side === "question") {
          const ms = performance.now() - p.t0;
          window.__wenguPerf?.answerToNext.push(ms);
          pendingLatency.current = null;
        }
        const stage = document.querySelector<HTMLElement>(".review-stage");
        if (stage) {
          stage.dataset.shownSeq = String(seq);
          stage.dataset.shownSide = side;
        }
      },
      onRequestReveal() {
        if (!busy.current && !document.querySelector("dialog[open]")) reveal();
      },
      onKey(m) {
        if (document.querySelector("dialog[open]")) return;
        const { key: k, ctrlKey, metaKey } = m.ev;
        const mod = ctrlKey || metaKey;
        const v = viewRef.current;
        // Rate only the side the frame has actually painted for the current card.
        if (!mod && /^[1-4]$/.test(k) && !(v.kind === "card" && c.isShown(v.side))) return;
        // Deck scripts can rewrite keys typed into the frame: suspend, bury, undo and flags need a key on the app page.
        if (c.runsScripts && (k === "@" || k === "-" || k === "z" || (mod && (k === "Z" || /^[1-7]$/.test(k))))) return;
        onKeyRef.current(m.ev, m.inInput);
      },
      onPlay(side, index) {
        const v = viewRef.current;
        if (v.kind !== "card" || !v.prepared) return;
        const tag = (side === "q" ? v.prepared.questionAv : v.prepared.answerAv)[index];
        if (tag) void audio.play([tag]);
      },
      onTyped(_seq, value) {
        typed.current = value;
      },
    };
  }, [audio, reveal]);

  const handleVisualReady = useCallback(() => {
    const stage = document.querySelector<HTMLElement>(".review-stage");
    const v = viewRef.current;
    if (stage && v.kind === "card") stage.dataset.shownSide = v.side;
    const p = pendingLatency.current;
    if (p && p.kind === "visual") {
      window.__wenguPerf?.answerToNext.push(performance.now() - p.t0);
      pendingLatency.current = null;
    }
  }, []);

  const handleVisualShortcut = useCallback((code: ShortcutKey) => {
    if (document.querySelector("dialog[open]")) return;
    const fk = shortcutToFrameKey(code);
    if (fk) onKeyRef.current(fk);
  }, []);

  // ---------------------------------------------------------------------------------------- render

  const counts = view.kind === "card" ? view.counts : null;
  const remaining = counts ? counts.new + counts.learning + counts.review : 0;
  const progress = answered + remaining > 0 ? answered / (answered + remaining) : 0;
  const card = view.kind === "card" ? view.card : null;
  useMacAction(action => {
    if (action === "editNote" && card) setEditing(card.knowledgePoint.id);
    if (action === "shortcuts") setHelpOpen(true);
  });
  const destination = backLabel(t);
  const showingVisual = view.kind === "card" && Boolean(view.visual && !view.textFallback);
  const n = (v: number) => formatNumber(v, lang);

  return (
    <div
      className={`review ${chatOpen ? "review-with-chat" : ""} ${settings.showIntervals ? "" : "hide-intervals"}`}
      data-mac={macDesktop ? "" : undefined}
      data-testid="review"
      data-phase={view.kind === "card" ? view.side : view.kind}
    >
      <div className="session-progress" aria-hidden="true">
        <div style={{ transform: `scaleX(${progress})` }} />
      </div>
      <header className="review-bar">
        <button type="button" className="page-back review-exit" aria-keyshortcuts="Escape" onClick={onExit} aria-label={destination} title={`${destination} (Esc)`}>
          <Icon name="arrowLeft" size={20} />
          <span>{t("common.back")}</span>
          <kbd aria-hidden="true">Esc</kbd>
        </button>
        <span className="review-deck" title={card?.deckName}>
          <span>{card?.deckName.split("::").pop()}</span>
        </span>
        <span className="spacer" />
        {counts && (
          <>
            <span className="review-left">{t("review.rest", { n: n(remaining) })}</span>
            <span className="review-counts" aria-label={t("review.remaining", { new: counts.new, learning: counts.learning, review: counts.review })} data-testid="review-counts">
              {(["new", "learning", "review"] as const).map((q) => (
                <span key={q} data-queue={q} className={`count ${card && queueOf(card) === q ? "count-current" : ""}`}>
                  <span className="count-label">{t(q === "new" ? "decks.new" : q === "learning" ? "decks.learning" : "decks.review")}</span> {n(counts[q])}
                </span>
              ))}
            </span>
          </>
        )}
        {view.kind === "card" && (
          <>
            {view.visual && (
              <button
                type="button"
                className={`chip visual-toggle ${!view.textFallback ? "is-visual" : ""}`}
                onClick={(e) => {
                  if (e.detail > 0) e.currentTarget.blur();
                  void toggleTextFallback();
                }}
                data-testid="visual-toggle"
                title={t(view.textFallback ? "review.visual.toVisual" : "review.visual.toText")}
              >
                {t(view.textFallback ? "review.visual.toVisual" : "review.visual.toText")}
              </button>
            )}
            <Menu
              label={t("review.flag")}
              trigger={<Icon name="flag" className={`flag-${view.card.item.flag}`} />}
              items={[1, 2, 3, 4, 5, 6, 7, 0].map((f) => ({
                label: t(`flag.${f}` as MessageKey) + (!macDesktop && view.card.item.flag === f && f ? " ✓" : ""),
                checked: macDesktop ? view.card.item.flag === f : undefined,
                icon: <span className={`flag-dot flag-bg-${f}`} />,
                hint: f ? modKey(String(f)) : undefined,
                onSelect: () => {
                  if (!macDesktop || f !== view.card.item.flag) void setFlag(f || view.card.item.flag);
                },
              }))}
            />
            {chatBridge && (
              <button
                type="button"
                aria-keyshortcuts="C"
                className="icon-btn"
                aria-expanded={chatOpen}
                onClick={(e) => {
                  e.currentTarget.blur();
                  if (chatOpen) closeChat();
                  else setChat({ cardKey: view.cardKey, open: true });
                }}
                title={`${t("review.chat")} (C)`}
                aria-label={t("review.chat")}
                data-testid="chat-toggle"
              >
                <Icon name="chat" />
              </button>
            )}
          </>
        )}
        <Menu
          label={t("common.more")}
          trigger={<Icon name="more" />}
          items={[
            { label: t("review.undo"), hint: "Z", disabled: !((view.kind === "card" || view.kind === "done") && view.undoLabel), onSelect: () => void undo() },
            { label: opensDialog(t("review.edit")), hint: "E", disabled: !card, onSelect: () => card && setEditing(card.knowledgePoint.id) },
            { label: opensDialog(t("review.info")), hint: "I", disabled: !card, onSelect: () => setInfoOpen(true) },
            { label: t("review.suspend"), hint: "@", disabled: !card, onSelect: () => void act("suspend") },
            { label: t("review.bury"), hint: "-", disabled: !card, onSelect: () => void act("bury") },
            { label: t("review.replay"), hint: "R", disabled: view.kind !== "card" || !view.prepared || (!view.prepared.questionAv.length && !view.prepared.answerAv.length), onSelect: replay },
            { label: t(settings.showIntervals ? "review.hideIntervals" : "review.showIntervals"), onSelect: () => updateSettings((s) => ({ showIntervals: !s.showIntervals })) },
            { label: t("review.shortcuts"), hint: "?", onSelect: () => setHelpOpen(true) },
          ]}
        />
        <DesktopUpdate />
      </header>

      <div className="review-body">
        <div className="review-stage">
          <div className={`paper ${view.kind === "card" ? "" : "is-hidden"}`}>
            {view.kind==="card"&&view.visual&&view.textFallback&&<Poster hash={view.side==="question"?view.visual.posterFront:view.visual.posterBack}/>}
            <CardFrame onController={onController} className={view.kind === "card" && !showingVisual ? "" : "is-hidden"} />
            {showingVisual && view.visual && (
              <VisualCard
                key={view.cardKey}
                itemId={view.card.item.id} template={ankiTemplateOf(view.card)} tags={view.card.knowledgePoint.tags}
                seed={attempt.current.seed}
                onResult={(result, permitted)=>{
                  if (viewRef.current !== view || busy.current || view.side !== "question" || document.querySelector("dialog[open]")) return;
                  attempt.current.result=result;
                  if (permitted && result.autoRate && performance.now() - shownAt.current >= 400 && result.outcome !== "completed")
                    void rate(result.outcome==="correct"?3:1,true);
                  else reveal();
                }}
                presentation={view.visual}
                phase={view.side === "answer" ? "reveal" : "question"}
                onRequestReveal={reveal}
                onShortcut={handleVisualShortcut}
                onReady={handleVisualReady}
                onSwitchToText={() => void toggleTextFallback()}
              />
            )}
          </div>
          {view.kind === "done" && <Done scoped={deckId !== null} view={view} />}
          {view.kind === "error" && (
            <div className="center-note" role="alert">
              <p>{t("common.error")}</p>
              <p className="muted small break">{view.message}</p>
              <button type="button" className="btn btn-ghost" onClick={() => void load()}>
                {t("common.retry")}
              </button>
            </div>
          )}
        </div>
      </div>

      {view.kind === "card" && (
        <footer className="review-actions">
          {view.side === "question" ? (
            <button type="button" className="btn btn-reveal" aria-keyshortcuts="Space Enter" onClick={reveal} data-testid="reveal">
              {t("review.show")}
              <kbd aria-hidden="true">Space</kbd>
            </button>
          ) : (
            <div className="ratings" role="group" aria-label={t("keys.rate")}>
              {RATINGS.map((r) => {
                const o = view.card.schedule.outcomes[r.name];
                return (
                  <button
                    key={r.name}
                    type="button"
                    className={`rate rate-${r.name}`}
                    onPointerDown={event => {
                      // Touch browsers may defer :active until the finger lifts.
                      if (event.pointerType === "touch" && event.isPrimary) event.currentTarget.dataset.pressed = "";
                    }}
                    onPointerUp={event => delete event.currentTarget.dataset.pressed}
                    onPointerCancel={event => delete event.currentTarget.dataset.pressed}
                    onLostPointerCapture={event => delete event.currentTarget.dataset.pressed}
                    onClick={() => void rate(r.rating)}
                    data-testid={`rate-${r.name}`}
                    aria-keyshortcuts={r.rating === 3 ? "3 Space Enter" : String(r.rating)}
                  >
                    <span className="rate-ivl" data-testid={`ivl-${r.name}`}>
                      {o.label}
                    </span>
                    <span className="rate-name">{t(r.key)}</span>
                    <kbd aria-hidden="true">{r.rating}</kbd>
                  </button>
                );
              })}
            </div>
          )}
        </footer>
      )}

      {chatBridge && (chatOpen || chatForCard) && view.kind === "card" && (
        <ReviewChat sessionKey={view.cardKey} autoFocus={chatForCard} open={chatOpen} bridge={chatBridge} side={view.side}
          card={view.card} onEdit={changeChatCard} frame={showingVisual ? null : ctl.current} onClose={closeChat} />
      )}
      {infoOpen && card && <CardInfo card={card} onClose={() => setInfoOpen(false)} />}
      {editing !== null && <EditNoteDialog noteId={editing} onClose={() => setEditing(null)} onSaved={() => void afterEdit()} />}
      <ShortcutsDialog reviewing open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

function Done({ view, scoped }: { scoped: boolean; view: Extract<View, { kind: "done" }> }) {
  const t = useT();
  const lang = useLang();
  return (
    <div className="done" data-testid="done">
      <span className="done-mark" aria-hidden="true">
        <Icon name="check" size={22} />
      </span>
      <h1 className="done-title">{t(view.limitedReviews ? "plan.finished" : scoped ? "review.deckDone" : "review.doneTitle")}</h1>
      <p className="done-body">{view.limitedReviews ? t("plan.limited", { n: view.limitedReviews }) : t(scoped ? "review.deckClear" : "review.doneBody")}</p>
      {view.stats && view.stats.today.reviews > 0 && (
        <span className="muted small">{t(scoped ? "review.inDeck" : "home.today")}</span>
      )}
      {view.stats && view.stats.today.reviews > 0 && (
        <div className="done-tiles">
          <div className="done-tile">
            <span>{t("home.reviewed")}</span>
            <b className="mono">{formatNumber(view.stats.today.reviews, lang)}</b>
          </div>
          <div className="done-tile">
            <span>{t("home.time")}</span>
            <b className="mono">{formatDuration(view.stats.today.timeMs, t)}</b>
          </div>
          <div className="done-tile">
            <span>{t("review.doneRemembered")}</span>
            <b className="mono">{formatNumber(Math.round(((view.stats.today.byRating[1] + view.stats.today.byRating[2] + view.stats.today.byRating[3]) / Math.max(1, view.stats.today.byRating.reduce((a, b) => a + b, 0))) * 100), lang)}%</b>
          </div>
        </div>
      )}
      {view.nextLearningDueAt !== null && <p className="muted small">{t("review.doneLearning", { time: formatTime(view.nextLearningDueAt, lang) })}</p>}
      {view.otherDue !== null && (view.otherDue > 0 ? (
        <button type="button" className="btn btn-primary" autoFocus onClick={() => navigate({ name: "review", deckId: null }, true)}>
          {t("review.elsewhere", { n: formatNumber(view.otherDue, lang) })}
        </button>
      ) : (
        <button type="button" className="btn btn-primary" autoFocus onClick={() => navigate({ name: "decks" }, true)}>
          {t("review.backToDecks")}
        </button>
      ))}
    </div>
  );
}
