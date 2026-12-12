// Standalone card document for the native readers. No account, collection or
// native object is exposed here. Deck markup lives only in an opaque iframe.
import { ComponentHost, themeFor, type LibraryBundle, type JsonObject } from "@wengu/runtime";
import type { AnkiTemplatePresentation, NoteType, VisualPresentation } from "@wengu/core";
import { prepareCard } from "../lib/cardPrep.ts";
import { analyseNoteType } from "../lib/renderMode.ts";
import { compareAnswer } from "../lib/typeans.ts";
import { dark, light, frameVars } from "../lib/theme.ts";
import type { FrameToHost, HostToFrame } from "./protocol.ts";

declare const CARD_FRAME: string, MATH_JAX: string, THREE_BUNDLE: LibraryBundle;
declare const CARD_DATA: string;
const bytes = (data: string) => Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
const input: {
  template: AnkiTemplatePresentation;
  visual?: VisualPresentation;
  noteType: NoteType;
  fields: string[];
  ord: number;
  media: Record<string, { mime: string; data: string }>;
} = JSON.parse(new TextDecoder().decode(bytes(CARD_DATA)));
const night = matchMedia("(prefers-color-scheme:dark)").matches;
const root = document.querySelector("main")!;
const button = document.querySelector("button")!;
const media: Record<string, Blob> = Object.create(null);
for (const [key, v] of Object.entries(input.media)) media[key] = new Blob([bytes(v.data)], { type: v.mime });
let port: MessagePort | undefined;
let visual: ComponentHost | undefined;
let typed = "";
let answer = false;
let audio: HTMLAudioElement | undefined;
let original = document.body.dataset.mode === "original";
let forceWengu = document.body.dataset.mode === "wengu";
const autoplay = document.body.dataset.audio === "yes";
const prepare = () => prepareCard({ presentation: input.template, noteType: input.noteType,
  analysis: analyseNoteType(input.noteType), fields: input.fields, ord: input.ord, modeSetting: forceWengu ? "wengu" : undefined,
  renderDefault: original ? "original" : "auto", labels: { replay: "重播", typePlaceholder: "输入答案" } });
let card = prepare();
function post(message: HostToFrame) { port?.postMessage(message); }
function play(side: "q" | "a", index = 0, auto = false) {
  const tag = (side === "q" ? card.questionAv : card.answerAv)[index];
  if (!tag || tag.kind !== "sound" || !media[tag.filename]) return;
  audio?.pause();
  const url = URL.createObjectURL(media[tag.filename]!);
  audio = new Audio(url);
  audio.onended = () => { URL.revokeObjectURL(url); if (auto) play(side, index + 1, true); };
  void audio.play().catch(() => URL.revokeObjectURL(url));
}
const compare = () => card.expected == null ? null : compareAnswer(typed, card.expected, card.typeSpec?.nc).html;
function reveal() {
  if (answer) return;
  answer = true;
  visual?.setPhase("reveal");
  post({ t: "reveal", seq: 1, typeCompare: compare() });
}
Object.assign(window, { reveal });
function textCard() {
  visual?.destroy();
  visual = undefined;
  root.replaceChildren();
  port?.close();
  card = prepare();
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.srcdoc = CARD_FRAME;
  frame.onload = () => {
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = (event: MessageEvent<FrameToHost>) => {
      const m = event.data;
      if (m.t === "typed") typed = m.value;
      if (m.t === "play") play(m.side, m.index);
      if (m.t === "requestReveal") document.title = "wengu-reveal";
      if (m.t === "shown") document.title = "wengu-" + m.side;
      if (m.t === "shown" && autoplay) play(m.side === "answer" ? "a" : "q", 0, true);
      if (m.t !== "ready") return;
      post({ t: "theme", theme: { dark: night, vars: frameVars(night ? dark : light) } });
      if (card.hasMath) post({ t: "mathjax", code: MATH_JAX });
      post({ t: "show", seq: 1, mode: card.decision.mode, question: card.question, answer: card.answer,
        css: card.css, cardClass: card.cardClass, media, emphasis: card.emphasis, side: answer ? "answer" : "question",
        typeCompare: answer ? compare() : null, tapToReveal: true });
    };
    frame.contentWindow!.postMessage({ t: "wengu-init" }, "*", [channel.port2]);
  };
  root.append(frame);
  button.textContent = original ? "自动排版" : "原版排版";
  button.onclick = () => { original = !original; forceWengu = false; textCard(); };
}
const v = input.visual;
if (v) {
  try {
    visual = new ComponentHost({
      container: root, libraries: { three: THREE_BUNDLE }, props: v.props as JsonObject,
      component: { manifest: v.manifest, source: v.source },
      theme: themeFor(night ? "dark" : "light"), mode: "review", phase: "question",
      hostCspCheck: "off", // The enclosing offline native document sets frame-src 'none'.
      onEvent(event) {
        if (event.type === "reveal-request") document.title = "wengu-reveal";
        if (event.type === "error" || event.type === "killed") queueMicrotask(textCard);
      },
    });
    button.textContent = "切换到文字";
    button.onclick = textCard;
  } catch { textCard(); }
} else textCard();
