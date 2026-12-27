import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AnkiTemplatePresentation, DeckNode, Id, KnowledgePointDetail, NoteType, ReviewItem, VisualPresentation } from "@wengu/core";

import { VisualCard } from "../card/VisualCard.tsx";
import { CardFrame } from "../card/CardFrame.tsx";
import type { FrameController } from "../card/frameController.ts";
import { frameCard, prepareFor, visualForItem } from "../card/prepare.ts";
import { cleanTree } from "../frame/sanitize.ts";
import { useApp } from "../lib/app.tsx";
import { formatDate, formatDays, formatDue } from "../lib/format.ts";
import { confirmAction, opensDialog, useLang, useT, type MessageKey, type Translate } from "../lib/i18n.ts";
import { AudioPlayer, type MediaCache } from "../lib/media.ts";

type AvTag = AnkiTemplatePresentation["questionAvTags"][number];
import { clozeKey, modKey, toolbarKey } from "../ui/Shortcuts.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/Icon.tsx";
import { AudioDialog, audioFile } from "./AudioDialog.tsx";
import { deckOptions, Select } from "../ui/Select.tsx";

// ------------------------------------------------------------------------------------------ field editor

// The editor alone renders controls. The persisted field remains an Anki sound tag.
function soundChip(name: string, t: Translate) {
  const chip = document.createElement("span");
  chip.className = "fe-sound";
  chip.contentEditable = "false";
  chip.dataset.wgSound = name;
  const label = /^voice-\d+\.wav$/.test(name) ? t("audio.recording") : name;
  for (const action of ["play", "remove"] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.soundAction = action;
    button.title = t(action === "play" ? "audio.play" : "audio.remove", { name: label });
    button.setAttribute("aria-label", button.title);
    if (action === "play") {
      const text = document.createElement("span");
      text.textContent = label;
      button.append(text);
    }
    chip.append(button);
  }
  return chip;
}

function renderSounds(root: DocumentFragment, t: Translate) {
  for (const el of root.querySelectorAll("[data-wg-sound]")) el.removeAttribute("data-wg-sound");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.data.includes("[sound:") && !node.parentElement?.closest("style,textarea,svg")) nodes.push(node);
  }
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    let start = 0;
    for (const match of node.data.matchAll(/\[sound:([^\]\r\n]+)\]/g)) {
      fragment.append(node.data.slice(start, match.index), soundChip(match[1]!, t));
      start = match.index + match[0].length;
    }
    if (start) {
      fragment.append(node.data.slice(start));
      node.replaceWith(fragment);
    }
  }
}

/**
 * Field HTML from shared decks is untrusted: it is cleaned (no scripts, handlers, frames) before it enters the
 * app's DOM, and media file names are swapped for the app's object URLs while editing (and back when saving).
 */
async function toEditable(html: string, media: MediaCache, t: Translate): Promise<string> {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  cleanTree(tpl.content, { restyle: false });
  for (const img of Array.from(tpl.content.querySelectorAll("img[src]"))) {
    const name = img.getAttribute("src")!;
    if (/^[a-z][a-z0-9+.-]*:/i.test(name)) {
      if (!/^(data|blob):/i.test(name)) img.removeAttribute("src");
      continue;
    }
    const url = await media.url(name);
    img.setAttribute("data-wg-media", name);
    if (url) img.setAttribute("src", url);
    else img.removeAttribute("src");
  }
  renderSounds(tpl.content, t);
  return tpl.innerHTML;
}

function fromEditable(el: HTMLElement): string {
  const clone = el.cloneNode(true) as HTMLElement;
  for (const img of Array.from(clone.querySelectorAll("img[data-wg-media]"))) {
    img.setAttribute("src", img.getAttribute("data-wg-media")!);
    img.removeAttribute("data-wg-media");
  }
  for (const chip of clone.querySelectorAll<HTMLElement>("[data-wg-sound]")) {
    chip.replaceWith(`[sound:${chip.dataset.wgSound}]`);
  }
  let html = clone.innerHTML;
  if (html === "<br>") html = "";
  return html;
}

export function FieldEditor(props: {
  name: string;
  value: string;
  onChange(v: string): void;
  rtl: boolean;
  autoFocus?: boolean;
  testId?: string;
  /** Compact, frameless presentation inside the Make card surface instead of a boxed field. */
  variant?: "card";
  placeholder?: string;
  /** Shows the cloze tool; returns the number for the next deletion. */
  nextCloze?(): number;
}) {
  const { db, media, toast } = useApp();
  const t = useT();
  const [mode, setMode] = useState<"rich" | "html">("rich");
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [audio, setAudio] = useState<{ file: File | null } | null>(null);
  const caret = useRef<Range | null>(null);
  const playback = useRef<{ chip: HTMLElement; player: HTMLAudioElement } | null>(null);
  const lastOut = useRef<string | null>(null);
  const { value } = props;

  // Load the value into the editable element unless it is the value we just produced ourselves (keeps the caret).
  useEffect(() => {
    if (mode !== "rich" || value === lastOut.current) return;
    let cancelled = false;
    lastOut.current = null;
    void toEditable(value, media, t).then((h) => {
      if (!cancelled && ref.current) ref.current.innerHTML = h;
    });
    return () => {
      cancelled = true;
    };
  }, [value, mode, media, t]);

  useEffect(() => {
    if (props.autoFocus) ref.current?.focus();
  }, [props.autoFocus]);

  const emit = () => {
    if (!ref.current) return;
    const v = fromEditable(ref.current);
    lastOut.current = v;
    props.onChange(v);
  };
  useEffect(() => () => {
    playback.current?.player.pause();
    playback.current = null;
  }, [mode]);
  const openAudio = (file: File | null = null) => {
    const selection = window.getSelection();
    caret.current = selection?.rangeCount && ref.current?.contains(selection.getRangeAt(0).commonAncestorContainer)
      ? selection.getRangeAt(0).cloneRange() : null;
    playback.current?.player.pause();
    playback.current = null;
    setAudio({ file });
  };
  const insertSound = (name: string) => {
    const el = ref.current;
    if (!el) return;
    const chip = soundChip(name, t);
    const range = caret.current;
    if (range && el.contains(range.commonAncestorContainer)) {
      range.deleteContents();
      range.insertNode(chip);
    } else el.append(chip);
    emit();
    requestAnimationFrame(() => {
      if (!el.contains(chip) || !el.isConnected) return;
      el.focus();
      const after = document.createRange();
      after.setStartAfter(chip);
      after.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(after);
    });
  };

  const soundAction = async (target: HTMLElement) => {
    const button = target.closest<HTMLButtonElement>("button[data-sound-action]");
    const chip = button?.closest<HTMLElement>("[data-wg-sound]");
    const name = chip?.dataset.wgSound;
    if (!button || !chip || !name) return;
    const previous = playback.current;
    if (button.dataset.soundAction === "remove") {
      if (previous?.chip === chip) {
        previous.player.pause();
        playback.current = null;
      }
      chip.remove();
      emit();
      return;
    }
    if (previous?.chip === chip && !previous.player.paused) {
      previous.player.pause();
      return;
    }
    previous?.player.pause();
    const player = previous?.chip === chip ? previous.player : new Audio();
    playback.current = { chip, player };
    const label = button.textContent ?? name;
    const mark = (on: boolean) => {
      chip.classList.toggle("is-playing", on);
      button.title = t(on ? "audio.pause" : "audio.play", { name: label });
      button.setAttribute("aria-label", button.title);
    };
    player.onpause = player.onended = () => mark(false);
    try {
      if (!player.src) {
        const url = await media.url(name);
        if (!chip.isConnected || player !== playback.current?.player) return;
        if (!url) return toast(t("audio.invalid"));
        player.src = url;
      }
      mark(true);
      await player.play();
    } catch {
      mark(false);
      if (player === playback.current?.player) toast(t("audio.invalid"));
    }
  };

  const exec = (cmd: string) => {
    ref.current?.focus();
    document.execCommand(cmd);
    emit();
  };

  const cloze = () => {
    if (!props.nextCloze) return;
    ref.current?.focus();
    const sel = window.getSelection()?.toString() ?? "";
    document.execCommand("insertText", false, `{{c${props.nextCloze()}::${sel}}}`);
    emit();
  };

  const insertImages = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    for (const file of imgs) {
      const ext = file.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
      const rawName = file.name && !/^image\.[a-z]+$/i.test(file.name) ? file.name : `paste-${Date.now()}.${ext === "jpeg" ? "jpg" : ext}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const stored = await db.putMedia(rawName, bytes);
      const url = media.remember(stored, file);
      if (mode === "html") {
        props.onChange((props.value ? `${props.value}\n` : "") + `<img src="${stored}">`);
        continue;
      }
      const el = ref.current;
      if (!el) continue;
      el.focus();
      const img = document.createElement("img");
      img.src = url;
      img.setAttribute("data-wg-media", stored);
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(img);
        range.setStartAfter(img);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        el.appendChild(img);
      }
      emit();
    }
  };

  return (
    <div className={`fe ${props.variant === "card" ? "fe-card" : ""}`} data-testid={props.testId}
      data-first={props.autoFocus ? "" : undefined}
      onKeyDown={event => {
        if (event.altKey && event.key === "F10") {
          event.preventDefault();
          event.currentTarget.querySelector<HTMLButtonElement>(".fe-tools button:not(:disabled)")?.focus();
        }
      }}>
      <div className="fe-head">
        <span className="fe-name">{props.name}</span>
        <span className="fe-tools" role="toolbar" aria-label={t("editor.tools")} aria-keyshortcuts="Alt+F10" title={`${t("editor.tools")} (${toolbarKey})`}
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const tools = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
            const at = tools.indexOf(document.activeElement as HTMLButtonElement);
            const next = e.key === "Home" ? 0 : e.key === "End" ? tools.length - 1 : (at + (e.key === "ArrowLeft" ? -1 : 1) + tools.length) % tools.length;
            tools[next]?.focus();
          }}>
          {mode === "rich" && (
            <>
              <button type="button" tabIndex={-1} className="tool" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("bold")} aria-label={t("editor.bold")} title={`${t("editor.bold")} (${modKey("B")})`}>
                <b>B</b>
              </button>
              <button type="button" tabIndex={-1} className="tool" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("italic")} aria-label={t("editor.italic")} title={`${t("editor.italic")} (${modKey("I")})`}>
                <i>I</i>
              </button>
              <button type="button" tabIndex={-1} className="tool" onMouseDown={(e) => e.preventDefault()} onClick={() => exec("underline")} aria-label={t("editor.underline")} title={`${t("editor.underline")} (${modKey("U")})`}>
                <u>U</u>
              </button>
              {props.nextCloze && (
                <button type="button" tabIndex={-1} className="tool tool-wide" onMouseDown={(e) => e.preventDefault()} onClick={cloze} aria-label={t("make.cloze")} title={`${t("make.cloze")} (${clozeKey})`}>
                  [...]
                </button>
              )}
              <button type="button" tabIndex={-1} className="tool" onMouseDown={(e) => e.preventDefault()} onClick={() => fileRef.current?.click()} aria-label={t("editor.image")} title={t("editor.image")}>
                <Icon name="image" size={15} />
              </button>
              <button type="button" className="tool fe-audio-tool" onMouseDown={e => e.preventDefault()}
                onClick={() => openAudio()} aria-label={opensDialog(t("audio.add"))} title={opensDialog(t("audio.add"))}>
                <Icon name="mic" size={15} /><span>{t("audio.label")}</span>
              </button>
            </>
          )}
          <button
            type="button"
            tabIndex={mode === "html" ? 0 : -1}
            className={`tool ${mode === "html" ? "is-on" : ""}`}
            aria-pressed={mode === "html"}
            onClick={() => {
              lastOut.current = null;
              setMode((m) => (m === "rich" ? "html" : "rich"));
            }}
            title={t(mode === "html" ? "editor.rich" : "editor.html")}
          >
            <Icon name="code" size={15} />
          </button>
        </span>
      </div>
      {audio && <div onKeyDown={e => e.stopPropagation()}>
        <AudioDialog initial={audio.file} onClose={() => setAudio(null)} insert={insertSound} />
      </div>}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void insertImages(files);
        }}
      />
      {mode === "rich" ? (
        <div
          ref={ref}
          className="fe-rich"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label={props.name}
          dir={props.rtl ? "rtl" : undefined}
          data-placeholder={props.placeholder}
          onInput={emit}
          onClick={e => void soundAction(e.target as HTMLElement)}
          onMouseDown={e => {
            if ((e.target as HTMLElement).closest("[data-wg-sound]")) e.preventDefault();
          }}
          onKeyDown={(e) => {
            if (e.key === "Tab" && !e.shiftKey && props.variant === "card") {
              const inputs = Array.from(e.currentTarget.closest(".make-sheet")?.querySelectorAll<HTMLElement>(".fe-rich, .fe-html, .make-tag-input") ?? []);
              const next = inputs[inputs.indexOf(e.currentTarget) + 1];
              if (next) { e.preventDefault(); next.focus(); }
            }
            if (props.nextCloze && (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
              e.preventDefault();
              cloze();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            const clip = files.find(audioFile);
            if (clip) {
              e.preventDefault();
              openAudio(clip);
              return;
            }
            const imgs = files.filter((f) => f.type.startsWith("image/"));
            if (imgs.length) {
              e.preventDefault();
              void insertImages(imgs);
              return;
            }
            e.preventDefault();
            document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
          }}
          onDrop={(e) => {
            const files = Array.from(e.dataTransfer.files);
            const clip = files.find(audioFile);
            if (clip) {
              e.preventDefault();
              openAudio(clip);
              return;
            }
            const imgs = files.filter((f) => f.type.startsWith("image/"));
            if (!imgs.length) return;
            e.preventDefault();
            void insertImages(imgs);
          }}
        />
      ) : (
        <textarea className="fe-html" aria-label={`${props.name} (HTML)`} value={value} onChange={(e) => props.onChange(e.target.value)} spellCheck={false} rows={4} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ items

export function flattenDecks(tree: DeckNode[]): DeckNode[] {
  const out: DeckNode[] = [];
  const walk = (ds: DeckNode[]) => {
    for (const d of ds) {
      out.push(d);
      walk(d.children);
    }
  };
  walk(tree);
  return out;
}

function itemName(nt: NoteType, item: ReviewItem, t: Translate): string {
  if (nt.kind === "cloze") return `Cloze ${item.ord + 1}`;
  return nt.templates[item.ord]?.name ?? t("editor.cardN", { n: item.ord + 1 });
}

function dueText(item: ReviewItem, lang: "zh" | "en", t: Translate): string {
  if (item.due.kind === "new") return t("editor.dueNew", { n: item.due.position });
  return formatDue(item.due.at, lang);
}

function ItemRow({ item, detail, decks, onChanged }: { item: ReviewItem; detail: KnowledgePointDetail; decks: DeckNode[]; onChanged(): void }) {
  const { db } = useApp();
  const t = useT();
  const lang = useLang();
  const status = item.status !== "active" ? t(`status.${item.status}` as MessageKey) : null;
  return (
    <li className="item" data-testid="item-row">
      <div className="item-main">
        <span className="item-name">{itemName(detail.noteType, item, t)}</span>
        <span className={`badge badge-${item.state}`}>{t(`state.${item.state}` as MessageKey)}</span>
        {status && <span className="badge badge-muted">{status}</span>}
        {item.flag > 0 && <span className={`flag-dot flag-bg-${item.flag}`} title={t(`flag.${item.flag}` as MessageKey)} />}
      </div>
      <dl className="item-facts">
        <div>
          <dt>{t("editor.due")}</dt>
          <dd>{dueText(item, lang, t)}</dd>
        </div>
        <div>
          <dt>{t("editor.interval")}</dt>
          <dd>{item.intervalDays ? formatDays(item.intervalDays, lang) : "—"}</dd>
        </div>
        <div>
          <dt>{t("editor.stability")}</dt>
          <dd>{item.memory ? formatDays(item.memory.stability, lang) : "—"}</dd>
        </div>
        <div>
          <dt>{t("editor.reps")}</dt>
          <dd>
            {item.reps}
            {item.lapses ? ` · ${t("editor.lapses")} ${item.lapses}` : ""}
          </dd>
        </div>
      </dl>
      <div className="item-actions">
        <Select size="sm" className="item-move" label={t("editor.moveTo")} value={item.deckId}
          options={deckOptions(decks.filter((d) => d.kind === "normal"))}
          onChange={async (v) => {
            await db.moveItems([item.id], v);
            onChanged();
          }} />
        {item.status === "buried" ? (
          <button type="button" className="btn btn-small btn-ghost" onClick={async () => (await db.unbury([item.id]), onChanged())}>
            {t("editor.unbury")}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-small btn-ghost"
            data-testid="item-suspend"
            onClick={async () => {
              await db.setSuspended([item.id], item.status !== "suspended");
              onChanged();
            }}
          >
            {t(item.status === "suspended" ? "editor.unsuspend" : "editor.suspend")}
          </button>
        )}
      </div>
    </li>
  );
}

// ------------------------------------------------------------------------------------------ preview

type PreviewSide = "question" | "answer";
type PreviewCard = { detail: KnowledgePointDetail; item: ReviewItem };

function TextPreview({ detail, item, side }: PreviewCard & { side: PreviewSide }) {
  const app = useApp();
  const t = useT();
  const [ctl, setCtl] = useState<FrameController | null>(null);
  const audio = useMemo(() => new AudioPlayer(app.media), [app.media]);
  const av = useRef<{ q: AvTag[]; a: AvTag[] }>({ q: [], a: [] });
  const onController = useCallback(
    (c: FrameController | null) => {
      setCtl(c);
      if (c)
        c.events = {
          onPlay: (side, i) => {
            const tag = av.current[side][i];
            if (tag) void audio.play([tag]);
          },
        };
    },
    [audio],
  );
  useEffect(() => () => audio.stop(), [audio]);
  useEffect(() => {
    if (!ctl) return;
    let cancelled = false;
    void (async () => {
      const p = await app.db.renderItem(item.id);
      const prepared = prepareFor(app, t, p, detail.noteTypeId, detail.fields, item.ord);
      const files = await app.media.get(prepared.media);
      av.current = { q: prepared.questionAv, a: prepared.answerAv };
      if (!cancelled) await ctl.show(frameCard(prepared, files, side));
    })();
    return () => {
      cancelled = true;
    };
  }, [ctl, item, detail, side, app, t]);
  return <CardFrame onController={onController} className="preview-frame" testId="preview-frame" />;
}

export function Preview({ detail, item, initialSide = "question", className, visual }: PreviewCard & {
  initialSide?: PreviewSide;
  className?: string;
  visual?: VisualPresentation | null;
}) {
  const t = useT();
  const [side, setSide] = useState<PreviewSide>(initialSide);
  const [mode, setMode] = useState<"text" | "visual">("visual");
  // A visual accepts one submitted result per mount. Going back starts another attempt.
  const [attempt, setAttempt] = useState(() => crypto.randomUUID());
  const reveal = () => setSide("answer");
  const selectSide = (next: PreviewSide) => {
    if (side === "answer" && next === "question" && visual && mode === "visual") setAttempt(crypto.randomUUID());
    setSide(next);
  };
  return (
    <div className={`preview ${className ?? ""}`}>
      <div className="preview-controls">
        {visual && (
          <div className="seg" role="group" aria-label={t("editor.presentation")}>
            {(["text", "visual"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} className={mode === m ? "is-on" : ""} onClick={() => setMode(m)}>
                {t(`editor.presentation.${m}`)}
              </button>
            ))}
          </div>
        )}
        <div className="seg" role="tablist" aria-label={t("editor.preview")}>
          {(["question", "answer"] as const).map((s) => (
            <button key={s} type="button" role="tab" aria-selected={side === s} className={side === s ? "is-on" : ""} onClick={() => selectSide(s)}>
              {t(`editor.side.${s}`)}
            </button>
          ))}
        </div>
      </div>
      {visual && mode === "visual" ? (
        <VisualCard
          key={attempt}
          seed={attempt}
          itemId={item.id} tags={detail.tags}
          presentation={visual}
          phase={side === "answer" ? "reveal" : "question"}
          onRequestReveal={reveal}
          onSwitchToText={() => setMode("text")}
          onShortcut={(code) => {
            // Only reveal locally. Never forward grading or other review actions.
            if (code === "Space" || code === "Enter") reveal();
          }}
        />
      ) : <TextPreview detail={detail} item={item} side={side} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ note editor

export function NoteEditor(props: { noteId: Id; onSaved?(): void; onDeleted?(): void; full?: boolean; onDirty?(dirty: boolean): void }) {
  const app = useApp();
  const { db, changed, toast } = app;
  const t = useT();
  const lang = useLang();
  const [detail, setDetail] = useState<KnowledgePointDetail | null>(null);
  const [fields, setFields] = useState<string[]>([]);
  const [tags, setTags] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [decks, setDecks] = useState<DeckNode[]>([]);
  const [previewItem, setPreviewItem] = useState(0);
  const [visuals, setVisuals] = useState<VisualPresentation[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { noteId, onDirty } = props;
  const drafts = app.drafts.notes;
  const [stored, setStored] = useState(true);
  const [conflict, setConflict] = useState(false);
  const baseVersion = useRef(0);
  useLayoutEffect(() => {
    if (detail && dirty) setStored(drafts.set(noteId, {
      fields, tags, noteTypeId: detail.noteTypeId, guid: detail.guid, modifiedAt: baseVersion.current,
    }));
  }, [drafts, noteId, detail, dirty, fields, tags]);

  /** Counts edits, so a reload after saving never throws away what was typed meanwhile. */
  const edits = useRef(0);
  const load = useCallback(
    async (since?: number) => {
      const [d, tree] = await Promise.all([db.getKnowledgePoint(noteId), props.full ? db.deckTree() : Promise.resolve([])]);
      setDetail(d);
      setDecks(flattenDecks(tree));
      if (d && (since === undefined || since === edits.current)) {
        const draft = drafts.get(noteId);
        const restore = draft?.guid === d.guid && draft.noteTypeId === d.noteTypeId && draft.fields.length === d.fields.length;
        baseVersion.current = restore ? draft.modifiedAt : d.modifiedAt;
        setConflict(restore && draft.modifiedAt !== d.modifiedAt);
        setFields(restore ? draft.fields : d.fields);
        setTags(restore ? draft.tags : d.tags.join(" "));
        setDirty(restore);
      }
    },
    [db, noteId, props.full, drafts],
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!props.full) return;
    let cancelled = false;
    void db.listVisualCards(noteId).then(
      (rows) => { if (!cancelled) setVisuals(rows); },
      () => {
        if (cancelled) return;
        setVisuals([]);
        toast(t("review.visual.failed"));
      },
    );
    return () => { cancelled = true; };
  }, [db, noteId, props.full, app.version, t, toast]);
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);

  const save = useCallback(async () => {
    if (!detail || !dirty || saving) return;
    if (conflict && !await confirmAction(t, "draft.confirmReplace", "action.replace")) return;
    setSaving(true);
    const at = edits.current;
    try {
      const tagList = tags.split(/\s+/).filter(Boolean);
      await db.updateKnowledgePoint({ id: detail.id, fields, tags: tagList });
      if (edits.current === at) {
        drafts.delete(noteId);
        setDirty(false);
      }
      await changed();
      toast(t("common.saved"));
      await load(at);
      props.onSaved?.();
    } finally {
      setSaving(false);
    }
  }, [detail, dirty, tags, fields, db, changed, toast, t, load, props, drafts, noteId, saving, conflict]);

  const itemsChanged = useCallback(async () => {
    await changed();
    await load(dirty ? -1 : edits.current);
  }, [changed, load, dirty]);

  if (!detail) return <div className="editor" aria-busy="true" />;
  const nt = detail.noteType;
  const selectedIndex = Math.min(previewItem, detail.items.length - 1);
  const selectedItem = detail.items[selectedIndex];

  return (
    <div
      className="editor"
      data-testid="note-editor"
      onKeyDown={(e) => {
        if (!e.nativeEvent.isComposing && !e.defaultPrevented && (e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "Enter")) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="editor-meta">
        <span className="pill">{nt.name}</span>
        <span className="muted small">
          {t("editor.created", { date: formatDate(detail.createdAt, lang) })} · {t("editor.modified", { date: formatDate(detail.modifiedAt, lang) })}
        </span>
      </div>
      {dirty && conflict && <p className="error-text" role="alert">{t("draft.conflict")}</p>}
      <section className="editor-fields" aria-label={t("editor.fields")}>
        {detail.fieldNames.map((name, i) => (
          <FieldEditor
            key={`${detail.id}-${i}`}
            name={detail.fieldNames.length === 2 && /^(Front|Back)$/.test(name) ? t(name === "Front" ? "make.frontHint" : "make.backHint") : name}
            value={fields[i] ?? ""}
            rtl={nt.fields[i]?.rtl ?? false}
            autoFocus={!props.full && i === 0}
            testId={`field-${i}`}
            onChange={(v) => {
              edits.current++;
              setFields((f) => f.map((x, j) => (j === i ? v : x)));
              setDirty(true);
            }}
          />
        ))}
        <label className="field">
          <span className="field-label">{t("editor.tags")}</span>
          <input
            className="input"
            value={tags}
            placeholder={t("editor.tagsHint")}
            data-testid="tags-input"
            onChange={(e) => {
              edits.current++;
              setTags(e.target.value);
              setDirty(true);
            }}
          />
        </label>
      </section>
      <div className="editor-save">
        <span className="muted small" aria-live="polite">
          {dirty ? t(stored ? "make.draft" : "draft.temporary") : ""}
        </span>
        {dirty && <button className="btn btn-quiet" disabled={saving} onClick={async () => {
          if (!await confirmAction(t, "editor.leaveUnsaved", "action.discard")) return;
          drafts.delete(noteId);
          baseVersion.current = detail.modifiedAt;
          setConflict(false);
          setFields(detail.fields);
          setTags(detail.tags.join(" "));
          setDirty(false);
        }}>{t("editor.discard")}</button>}
        <button type="button" className="btn btn-primary" disabled={!dirty || saving} onClick={() => void save()} aria-keyshortcuts="Control+S Meta+S Control+Enter Meta+Enter" title={`${t("common.save")} (${modKey("S")} / ${modKey("Enter")})`} data-testid="save-note">
          {t("common.save")} <kbd aria-hidden="true">{modKey("S")}</kbd>
        </button>
      </div>

      {props.full && (
        <>
          <section className="editor-section">
            <h3 className="section-label">{t("editor.cards")}</h3>
            <ul className="items">
              {detail.items.map((it) => (
                <ItemRow key={it.id} item={it} detail={detail} decks={decks} onChanged={() => void itemsChanged()} />
              ))}
            </ul>
          </section>
          {selectedItem && (
            <section className="editor-section">
              <div className="section-label-row">
                <h3 className="section-label">{t("editor.preview")}</h3>
                {detail.items.length > 1 && (
                  <Select size="sm" label={t("editor.cards")} value={selectedIndex}
                    options={detail.items.map((it, i) => ({ value: i, label: itemName(nt, it, t) }))}
                    onChange={setPreviewItem} />
                )}
              </div>
              <Preview key={selectedItem.id} detail={detail} item={selectedItem} visual={visualForItem(visuals, selectedItem.ord)} />
            </section>
          )}
          <section className="editor-section editor-danger">
            <button type="button" className="btn btn-ghost btn-danger" onClick={() => setConfirmDelete(true)} data-testid="delete-note">
              <Icon name="trash" /> {opensDialog(t("editor.deleteNote"))}
            </button>
          </section>
          <Dialog
            open={confirmDelete}
            title={t("editor.deleteNote")}
            onClose={() => setConfirmDelete(false)}
            width="sm"
            footer={
              <>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)} autoFocus>
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="btn btn-danger-solid"
                  data-testid="confirm-delete"
                  onClick={async () => {
                    setConfirmDelete(false);
                    await db.deleteKnowledgePoints([detail.id]);
                    drafts.delete(noteId);
                    await changed();
                    toast(t("editor.deleted"), {
                      label: t("common.undo"),
                      run: async () => {
                        await db.undo();
                        await changed();
                      },
                    });
                    props.onDeleted?.();
                  }}
                >
                  {t("common.delete")}
                </button>
              </>
            }
          >
            <p>{t("editor.deleteConfirm", { n: detail.items.length })}</p>
          </Dialog>
        </>
      )}
    </div>
  );
}

export function EditNoteDialog(props: { noteId: Id; onClose(): void; onSaved(): void }) {
  const t = useT();
  const [dirty, setDirty] = useState(false);
  const { drafts } = useApp();
  const close = async () => {
    if (dirty && !await confirmAction(t, "editor.leaveUnsaved", "action.discard")) return;
    if (dirty) drafts.notes.delete(props.noteId);
    props.onClose();
  };
  return (
    <Dialog open title={t("review.edit")} onClose={close} width="lg">
      <NoteEditor noteId={props.noteId} onSaved={props.onSaved} onDirty={setDirty} />
    </Dialog>
  );
}
