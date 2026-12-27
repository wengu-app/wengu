import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { KnowledgePoint, ReviewCard } from "@wengu/core";

import type { FrameController } from "../card/frameController.ts";
import { useApp } from "../lib/app.tsx";
import { chatFields, proposedEdit, type CardEdit, type ChatEditAction, type ChatEditResult } from "../lib/chatFields.ts";
import { host } from "../lib/desktop.ts";
import { useLang, useT } from "../lib/i18n.ts";
import { maxCardText, maxQuestion, pendingEditText, reviewPrompt, type ChatProvider, type ChatError, type ChatSide, type ChatTurn, type ReviewChatBridge } from "../lib/reviewChat.ts";
import { updateSettings, useSettings } from "../lib/settings.ts";
import { useChatAgents } from "../lib/useChatAgents.ts";
import { WaitingMark } from "../ui/BrandMark.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Select } from "../ui/Select.tsx";
import { ChatPreferences } from "./Settings.tsx";
import { ChatApiDialog } from "./ChatApiDialog.tsx";
import { ChatEditPreview, type EditView } from "./ChatEditPreview.tsx";

type Props = {
  sessionKey: number;
  autoFocus: boolean;
  card: ReviewCard;
  onEdit(base: KnowledgePoint, action: ChatEditAction): Promise<ChatEditResult>;
  bridge: ReviewChatBridge;
  open: boolean;
  side: "question" | "answer";
  frame: FrameController | null;
  onClose(): void;
};

const loadMarkdown = () => import("./ChatMarkdown.tsx");
const Reply = lazy<ComponentType<{ text: string }>>(() => loadMarkdown().catch(() => ({
  default: ({ text }) => <>{text}</>,
})));

// Keep live drag updates local so the conversation and review card don't re-render on every move.
function ChatPanel({ children, open, onEscape }: { children: ReactNode; open: boolean; onEscape(): void }) {
  const t = useT();
  const { chatWidth } = useSettings();
  const [viewport, setViewport] = useState(window.innerWidth);
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ id: number; right: number; start: number } | null>(null);
  useLayoutEffect(() => {
    const resize = () => {
      // A layout change can remove the captured divider before pointerup.
      drag.current = null;
      setPreview(undefined);
      setViewport(window.innerWidth);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const sideBySide = viewport > 760;
  const min = 312;
  const max = Math.min(720, Math.floor(viewport / 2));
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)));
  const initial = viewport <= 940 ? min : Math.min(440, Math.max(324, viewport * 0.31));
  const width = clamp(preview ?? chatWidth ?? initial);
  return (
    <aside className="review-chat" data-testid="review-chat" aria-label={t("review.chat")}
      style={{ width: sideBySide ? width : undefined, display: open ? undefined : "none" }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.nativeEvent.isComposing && !document.querySelector("dialog[open]")) {
          e.preventDefault();
          onEscape();
        }
      }}>
      {sideBySide && (
        <div className="chat-resize" role="separator" tabIndex={0} aria-orientation="vertical"
          aria-label={t("chat.width")} title={t("chat.resize")}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} aria-valuetext={`${width} px`}
          onPointerDown={e => {
            if (e.button !== 0 || !e.isPrimary) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, right: e.clientX + width, start: e.clientX };
          }}
          onPointerMove={e => {
            if (drag.current?.id === e.pointerId) setPreview(clamp(drag.current.right - e.clientX));
          }}
          onPointerUp={e => {
            const from = drag.current;
            if (from?.id === e.pointerId && e.clientX !== from.start) {
              updateSettings({ chatWidth: clamp(from.right - e.clientX) });
            }
          }}
          onLostPointerCapture={() => { drag.current = null; setPreview(undefined); }}
          onDoubleClick={() => updateSettings({ chatWidth: null })}
          onKeyDown={e => {
            const next = { ArrowLeft: width + 16, ArrowRight: width - 16, Home: min, End: max }[e.key];
            if (typeof next !== "number") return;
            e.preventDefault();
            updateSettings({ chatWidth: clamp(next) });
          }}
        />
      )}
      {children}
    </aside>
  );
}

/** The panel and selected provider persist across reviews. Only the conversation is keyed to one card. */
export function ReviewChat(props: Props) {
  const agents = useChatAgents(props.bridge);
  const [override, setOverride] = useState<ChatProvider>();
  // Warm all three modules when opening the panel, not on each new card.
  useEffect(() => {
    if (props.open) void Promise.allSettled([loadMarkdown(), import("katex"), import("../lib/chatHighlight.ts")]);
  }, [props.open]);
  return (
    <ChatPanel open={props.open} onEscape={props.onClose}>
      <Conversation key={props.sessionKey} {...props} agents={agents} override={override} setOverride={setOverride} />
    </ChatPanel>
  );
}

type Turn = ChatTurn & { edit?: CardEdit; editView?: EditView };

function Conversation({ bridge, open, side, frame, onClose, card, autoFocus, onEdit, agents, override, setOverride }: Props & {
  agents: ReturnType<typeof useChatAgents>;
  override: ChatProvider | undefined;
  setOverride(value: ChatProvider | undefined): void;
}) {
  const app = useApp();
  const t = useT();
  const lang = useLang();
  const settings = useSettings();
  const { selected, options, names, apis, missingMessage, loading, refresh } = agents;
  const requested = override ?? selected;
  const source = options.find(o => o.value === requested);
  const agent = source?.value;
  // Even if the provider ID is unchanged, a different endpoint or key starts a fresh chat.
  const thread = source?.revision ?? agent;
  const originalDefault = useRef(settings.chatAgent);
  const [preferences, setPreferences] = useState(false);
  const [apiOpen, setApiOpen] = useState(false);
  const [attach, setAttach] = useState(true);
  const [draft, setDraft] = useState("");
  const [threads, setThreads] = useState<Record<string, Turn[]>>({});
  const [saving, setSaving] = useState(false);
  const [undoable, setUndoable] = useState<{ edit: CardEdit; stepId: number } | null>(null);
  const history = (thread ? threads[thread] : undefined) ?? [];
  const [pending, setPending] = useState<Turn | null>(null);
  const [error, setError] = useState<Exclude<ChatError, "cancelled"> | "noText" | null>(null);
  const active = useRef<ChatTurn | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const withCard = attach && !!frame && settings.chatCardLimit > 0;

  useLayoutEffect(() => {
    // An already open panel must not take Space, Enter or rating keys from the next card.
    if (open && autoFocus && !preferences) input.current?.focus();
  }, [open, autoFocus, agent, preferences]);

  // The toolbar and frame can also dismiss the panel without a key event in this component.
  useEffect(() => {
    if (!open && active.current) stop();
  }, [open]);

  useLayoutEffect(() => () => {
    if (active.current) bridge.stop();
    active.current = null;
  }, [bridge]);

  useLayoutEffect(() => {
    const el = log.current;
    const turn = el?.lastElementChild;
    if (!el || !turn || !atEnd.current) return;
    // A whole answer may arrive in a single chunk. Keep its beginning in view on short screens.
    const top = turn.getBoundingClientRect().top - el.getBoundingClientRect().top;
    if (top > 0) el.scrollTop += top;
  }, [pending, threads, error, open, agent]);

  function stop() {
    const turn = active.current;
    if (!turn) return;
    active.current = null;
    bridge.stop();
    setPending(null);
    setDraft(current => current || turn.question);
    input.current?.focus();
  }

  async function send(message: string) {
    const question = message.trim();
    if (!agent || !thread || !question || active.current || saving) return;
    const turn: Turn = { question, answer: "" };
    active.current = turn;
    atEnd.current = true;
    setError(null);
    setPending({ ...turn });
    setDraft("");
    input.current?.focus();
    let frameId: number | undefined;
    let failure: ChatError | "noText" | null = null;
    try {
      const text = withCard ? (await frame.readText(side)).trim() : "";
      if (active.current !== turn) return;
      if (withCard && !text) failure = "noText";
      else {
        const attached = text.slice(0, Math.min(maxCardText, settings.chatCardLimit));
        const base = card.knowledgePoint;
        let fields: Partial<Record<ChatSide, number>> = {};
        if (attached && attached === text) {
          const noteType = app.noteType(base.noteTypeId) ?? (await app.db.getKnowledgePoint(base.id))?.noteType;
          if (active.current !== turn) return;
          if (noteType?.id === base.noteTypeId) fields = chatFields(noteType, card.item.ord, base.fields);
          if (side === "question") delete fields.back;
        }
        const prompt = reviewPrompt({ question, card: attached, revealed: side === "answer", editable: Object.keys(fields) as ChatSide[],
          instructions: settings.chatInstructions, history, lang });
        failure = await bridge.ask(agent, prompt, part => {
          if (active.current !== turn) return;
          turn.answer += part;
          // Coalesce bursts of tokens into at most one Markdown parse per frame.
          frameId ??= requestAnimationFrame(() => {
            frameId = undefined;
            if (active.current === turn) setPending({ ...turn });
          });
        }, source.revision);
        if (!failure && active.current === turn) {
          const edit = proposedEdit(turn.answer, base, fields);
          if (edit) turn.edit = edit;
        }
      }
    } catch {
      failure = "failed";
    } finally {
      if (frameId !== undefined) cancelAnimationFrame(frameId);
    }
    if (active.current !== turn) return;
    active.current = null;
    setPending(null);
    if (failure || !turn.answer.trim()) {
      if (failure !== "cancelled") setError(failure ?? "failed");
      if (failure === "noText") setAttach(false);
      setDraft(current => current || question);
    } else {
      setThreads(prev => ({ ...prev, [thread]: [...(prev[thread] ?? []), turn] }));
    }
  }

  if (!open) return null;
  const turns = pending ? [...history, { ...pending, answer: pendingEditText(pending.answer) }] : history;
  const sendKey = settings.chatSendKey === "modEnter";
  return (
    <>
      <header className="chat-head">
        <h2>{t("review.chat")}</h2>
        <span className="spacer" />
        {history.length > 0 && thread && !pending && (
          <button type="button" className="icon-btn" aria-label={t("chat.new")} title={t("chat.new")}
            onClick={() => { setThreads({ ...threads, [thread]: [] }); setError(null); input.current?.focus(); }}>
            <Icon name="plus" />
          </button>
        )}
        <button type="button" className="icon-btn" title={t("chat.settings")} aria-label={t("chat.settings")} aria-haspopup="dialog"
          disabled={!!pending} onClick={() => { originalDefault.current = settings.chatAgent; setPreferences(true); }}>
          <Icon name="settings" size={17} />
        </button>
        <button type="button" className="icon-btn" title={t("common.close")} aria-label={t("common.close")} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      {!agent ? (
        <div className="chat-empty">
          <p>{!loading && requested && options.length ? missingMessage(requested) : t(loading ? "common.loading" : host.shell ? "chat.none" : "chat.webNone")}</p>
          {!loading && requested && options.length > 0 && (
            <Select label={t("chat.agent")} className="select-btn select-btn-sm" value={requested} options={options} onChange={setOverride}>
              {t("chat.agent")} <Icon name="chevronDown" size={15} />
            </Select>
          )}
          {!loading && host.shell && <button type="button" className="btn btn-ghost btn-small" onClick={refresh}>{t("chat.refresh")}</button>}
          {!loading && !options.length && <button type="button" className="btn btn-primary btn-small" onClick={() => setApiOpen(true)}>{t("chat.addApi")}</button>}
        </div>
      ) : (
        <>
          <div className="chat-log" role="log" ref={log} aria-busy={!!pending}
            onScroll={e => {
              const el = e.currentTarget;
              atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
            }}>
            {turns.map((turn, i) => {
              const { edit } = turn;
              const message = edit?.message ?? turn.answer;
              return (
                <div key={thread + ":" + i} className="chat-turn">
                  <p className="chat-question" dir="auto">{turn.question}</p>
                  {message && <div className="chat-reply" dir="auto">
                    <Suspense fallback={message}><Reply text={message} /></Suspense>
                  </div>}
                  {edit && thread ? <ChatEditPreview edit={edit} current={card.knowledgePoint} disabled={!!pending || saving || !frame}
                    mode={turn.editView ?? "compare"}
                    setMode={editView => setThreads(prev => ({
                      ...prev, [thread]: prev[thread]!.map(t => t.edit === edit ? { ...t, editView } : t),
                    }))}
                    undoStepId={undoable?.edit === edit ? undoable.stepId : null}
                    onChange={async action => {
                      setSaving(true);
                      try {
                        const result = await onEdit(card.knowledgePoint, action);
                        if ("error" in result) return result.error;
                        setUndoable(result.undoStepId === null ? null : { edit, stepId: result.undoStepId });
                        return null;
                      } finally {
                        setSaving(false);
                      }
                    }} /> : !message && <p className="chat-wait" role="status">
                    <WaitingMark />
                    {t("chat.wait", { name: names[agent] })}
                  </p>}
                </div>
              );
            })}
          </div>
          <div className="chat-compose">
            {!turns.length && !error && withCard && !draft && (
              <div className="chat-suggestions">
                {(side === "answer" ? ["chat.explain", "chat.example"] as const : ["chat.hint", "chat.think"] as const).map(key => (
                  <button type="button" key={key} onClick={() => void send(t(key))}>
                    {t(key)} <Icon name="arrowRight" size={15} />
                  </button>
                ))}
              </div>
            )}
            {!frame && <p className="small muted">{t("chat.visual")}</p>}
            {error && <p className="error-text" role="alert">{t(!host.shell && error === "connection" ? "chat.webConnection" : `chat.${error}`, { name: names[agent] })}</p>}
            <div className="chat-editor">
              {frame && settings.chatCardLimit > 0 && (
                <button type="button" className="chat-context" aria-pressed={attach} disabled={!!pending}
                  title={t(attach ? "chat.detach" : "chat.attach")} onClick={() => { setAttach(!attach); input.current?.focus(); }}>
                  <Icon name="card" size={15} />
                  {t(!attach ? "chat.attach" : side === "answer" ? "chat.both" : "chat.front")}
                  <Icon name={attach ? "close" : "plus"} size={13} />
                </button>
              )}
              <textarea ref={input} data-testid="chat-input" rows={2} maxLength={maxQuestion}
                aria-label={t("chat.ask")} placeholder={t(turns.length ? "chat.followUp" : "chat.ask")}
                value={draft} onChange={e => setDraft(e.currentTarget.value)}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key !== "Enter" || e.shiftKey || e.altKey) return;
                  if (sendKey && !e.metaKey && !e.ctrlKey) return;
                  e.preventDefault();
                  if (!e.repeat) void send(draft);
                }} />
              <div className="chat-tools">
                <Select label={t("chat.agent")} size="sm" className="chat-agent" value={agent} options={options}
                  data-testid="chat-agent" disabled={!!pending} onChange={value => { setOverride(value); setError(null); atEnd.current = true; }} />
                {pending
                  ? <button type="button" data-testid="chat-stop" className="chat-send" aria-label={t("chat.stop")} title={t("chat.stop")} onClick={stop}><span /></button>
                  : <button type="button" data-testid="chat-send" className="chat-send" aria-label={t("chat.send")} title={t("chat.send")} disabled={!draft.trim() || saving} onClick={() => void send(draft)}><Icon name="arrowUp" /></button>}
              </div>
            </div>
          </div>
        </>
      )}
      {apiOpen && <ChatApiDialog bridge={bridge} apis={apis} onClose={changed => {
        setApiOpen(false);
        if (changed) { setOverride(undefined); refresh(); }
      }} />}
      {preferences && (
        <Dialog open title={t("chat.settings")} width="sm" onClose={() => {
          setPreferences(false);
          setError(null);
          if (settings.chatAgent !== originalDefault.current) setOverride(undefined);
          refresh();
        }}>
          <ChatPreferences bridge={bridge} onApiChange={() => setOverride(undefined)} />
        </Dialog>
      )}
    </>
  );
}
