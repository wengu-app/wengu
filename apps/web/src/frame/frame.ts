/**
 * The card frame: runs inside `<iframe sandbox="allow-scripts">` (opaque origin, no network by CSP). It receives
 * card HTML and media Blobs from the app over a private MessagePort, turns the Blobs into blob: URLs of its own
 * (an opaque-origin frame cannot load the app's blob: URLs), and renders the card:
 *
 *  - original: native reader only, when explicitly requested;
 *  - interactive: preserve template behaviour and visibility within Wengu typography;
 *  - wengu: the same content cleaned of the deck's scripts and styling, set in Wengu's typography.
 *
 * The frame stays alive across cards (like Anki's reviewer webview), so media and MathJax are loaded once.
 */
import { maxCardText } from "../lib/reviewChat.ts";
import { replaceMediaReferences } from "@wengu/core";
import { decideCardLayout, extractSideMetrics, type CardLayout } from "./layout.ts";
import type { FrameKey, FrameTheme, FrameToHost, HostToFrame, ShowCard } from "./protocol.ts";
import { cleanHtml } from "./sanitize.ts";
import { BASE_CSS, ORIGINAL_CSS, WENGU_CSS } from "./styles.ts";

// Captured before any deck script runs, so a template cannot intercept or forge our messages by patching prototypes.
const portPost = MessagePort.prototype.postMessage;
const apply = Reflect.apply;
function protoGetter<T, K extends keyof T>(proto: object, name: K): (this: T) => T[K] {
  for (let p: object | null = proto; p; p = Object.getPrototypeOf(p)) {
    const g = Object.getOwnPropertyDescriptor(p, name)?.get;
    if (g) return g as (this: T) => T[K];
  }
  throw new Error(`Missing getter: ${String(name)}`);
}
const getData = protoGetter<MessageEvent, "data">(MessageEvent.prototype, "data");
const getSource = protoGetter<MessageEvent, "source">(MessageEvent.prototype, "source");
const getPorts = protoGetter<MessageEvent, "ports">(MessageEvent.prototype, "ports");
const getKey = protoGetter<KeyboardEvent, "key">(KeyboardEvent.prototype, "key");
const getCode = protoGetter<KeyboardEvent, "code">(KeyboardEvent.prototype, "code");
const getCtrlKey = protoGetter<KeyboardEvent, "ctrlKey">(KeyboardEvent.prototype, "ctrlKey");
const getMetaKey = protoGetter<KeyboardEvent, "metaKey">(KeyboardEvent.prototype, "metaKey");
const getAltKey = protoGetter<KeyboardEvent, "altKey">(KeyboardEvent.prototype, "altKey");
const getShiftKey = protoGetter<KeyboardEvent, "shiftKey">(KeyboardEvent.prototype, "shiftKey");
const getIsComposing = protoGetter<KeyboardEvent, "isComposing">(KeyboardEvent.prototype, "isComposing");
const getKeyCode = protoGetter<KeyboardEvent, "keyCode">(KeyboardEvent.prototype, "keyCode");
const getTarget = protoGetter<Event, "target">(Event.prototype, "target");
const preventDefault = Event.prototype.preventDefault;
const createObjectURL = URL.createObjectURL.bind(URL);
const raf = window.requestAnimationFrame.bind(window);
let send: (m: FrameToHost) => void = () => {};

interface MathJaxApi {
  typesetPromise(els: Element[]): Promise<void>;
  typesetClear(els: Element[]): void;
  startup: { defaultReady(): void; promise: Promise<void> };
}
const mj = () => (window as unknown as { MathJax?: MathJaxApi }).MathJax;

const media = new Map<string, string>();
let mathReady: Promise<void> | null = null;

let current: ShowCard | null = null;
let answerStash: Promise<void> = Promise.resolve();
let theme: FrameTheme = { dark: false, vars: {} };
let layout: CardLayout = { centered: false, shortPrompt: false, promptHeading: false };
let revealed = false;

let qa: HTMLElement;
let stash: HTMLElement;
let modeStyle: HTMLStyleElement;
let deckStyle: HTMLStyleElement;

function setup(): void {
  const base = document.createElement("style");
  base.textContent = BASE_CSS;
  modeStyle = document.createElement("style");
  deckStyle = document.createElement("style");
  document.head.append(base, modeStyle, deckStyle);
  qa = document.createElement("div");
  qa.id = "qa";
  stash = document.createElement("div");
  stash.setAttribute("aria-hidden", "true");
  stash.style.cssText = "position:absolute;left:-10000px;top:0;width:min(40em,100vw);visibility:hidden;pointer-events:none";
  document.body.append(qa, stash);

  window.addEventListener("keydown", onKey, true);
  document.addEventListener("click", onClick, true);
  // Let card controls and template handlers consume clicks before the reviewer.
  window.addEventListener("click", onCardClick);
  document.addEventListener("input", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "typeans" && current) send({ t: "typed", seq: current.seq, value: (t as HTMLInputElement).value });
  });
  window.addEventListener("error", (e) => send({ t: "error", message: String(e.message) }));
}

// ------------------------------------------------------------------------------------------ input

function onKey(e: KeyboardEvent): void {
  if (!e.isTrusted || apply(getIsComposing, e, []) || apply(getKeyCode, e, []) === 229) return;
  const key = apply(getKey, e, []);
  if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta") return;
  const t = apply(getTarget, e, []) as HTMLElement | null;
  // Once the answer is being revealed, the type-in box is on its way out: keys typed into it are reviewer keys.
  const inInput = !!t && (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable) && !(revealed && t.id === "typeans");
  if (inInput && key !== "Enter" && key !== "Escape") return;
  if (key === " " || (inInput && key === "Enter")) apply(preventDefault, e, []);
  const ev: FrameKey = {
    key,
    code: apply(getCode, e, []),
    ctrlKey: apply(getCtrlKey, e, []),
    metaKey: apply(getMetaKey, e, []),
    altKey: apply(getAltKey, e, []),
    shiftKey: apply(getShiftKey, e, []),
  };
  send({ t: "key", ev, inInput });
}

function onCardClick(e: MouseEvent): void {
  if (!current?.tapToReveal || revealed || !e.isTrusted || e.defaultPrevented) return;
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  if (!document.getSelection()?.isCollapsed || !(e.target instanceof Element)) return;
  if (e.target.closest(
    'a, button, input, textarea, select, label, summary, audio, video, canvas, [contenteditable], [onclick], ' +
    '[role="button"], [role="link"], [role="slider"], [role="checkbox"], [draggable="true"], [data-wg-play]',
  )) return;
  send({ t: "requestReveal", seq: current.seq });
}

function onClick(e: MouseEvent): void {
  const target = e.target as Element | null;
  if (!target || !e.isTrusted) return;
  const play = target.closest("[data-wg-play]");
  if (play) {
    e.preventDefault();
    const [side, index] = (play.getAttribute("data-wg-play") ?? "").split(":");
    if ((side === "q" || side === "a") && index !== undefined) send({ t: "play", side, index: Number(index) });
    return;
  }
  const hint = target.closest("a.hint");
  if (hint) {
    e.preventDefault();
    const next = hint.nextElementSibling;
    if (next instanceof HTMLElement && next.classList.contains("hint")) {
      (hint as HTMLElement).style.display = "none";
      next.style.display = "block";
    }
    return;
  }
  // Links would navigate the frame away (and are blocked by the app's frame-src anyway).
  const link = target.closest("a[href]");
  if (link && !(link.getAttribute("href") ?? "").startsWith("#")) e.preventDefault();
}

// ------------------------------------------------------------------------------------------ media & math

function addMedia(files: Record<string, Blob>): void {
  for (const [name, blob] of Object.entries(files)) if (!media.has(name)) media.set(name, createObjectURL(blob));
}

const withMedia = (html: string) => replaceMediaReferences(html, (name) => media.get(name));

function loadMathJax(code: string): void {
  if (mathReady) return;
  mathReady = new Promise<void>((resolve) => {
    (window as unknown as { MathJax: unknown }).MathJax = {
      tex: {
        inlineMath: [["\\(", "\\)"]],
        displayMath: [["\\[", "\\]"]],
        processEscapes: false,
        processEnvironments: false,
        processRefs: false,
      },
      svg: { fontCache: "global" },
      options: { enableMenu: false },
      loader: { load: [] },
      startup: {
        typeset: false,
        ready() {
          const m = mj()!;
          m.startup.defaultReady();
          // Typeset one formula off-screen so the first real card does not pay MathJax's first-run cost.
          void m.startup.promise
            .then(() => (m as unknown as { tex2svgPromise?: (s: string) => Promise<unknown> }).tex2svgPromise?.("x^2"))
            .catch(() => undefined)
            .then(() => resolve());
        },
      },
    };
    const s = document.createElement("script");
    s.src = createObjectURL(new Blob([code], { type: "text/javascript" }));
    s.onerror = () => resolve();
    document.head.append(s);
  });
}

function hasMath(el: Element): boolean {
  const text = el.textContent ?? "";
  return text.includes("\\(") || text.includes("\\[");
}

/** Anki renders [latex] to images with an external LaTeX install; when the image is not in the collection, typeset the source with MathJax. */
function latexFallback(root: Element): void {
  for (const img of Array.from(root.querySelectorAll("img.latex"))) {
    const src = img.getAttribute("src") ?? "";
    if (src.startsWith("blob:") || src.startsWith("data:")) continue;
    const tex = (img.getAttribute("alt") ?? "").trim();
    if (!tex) continue;
    const span = document.createElement("span");
    span.className = "wg-latex-fallback";
    const display = /^\\begin\{displaymath\}([\s\S]*)\\end\{displaymath\}$/.exec(tex);
    const inline = /^\$([\s\S]*)\$$/.exec(tex);
    if (display) span.textContent = `\\[${display[1]}\\]`;
    else if (inline) span.textContent = `\\(${inline[1]}\\)`;
    else span.textContent = /\$/.test(tex) ? tex.replace(/\$\$([\s\S]+?)\$\$|\$([\s\S]+?)\$/g, (_w, d?: string, i?: string) => (d !== undefined ? `\\[${d}\\]` : `\\(${i}\\)`)) : `\\(${tex}\\)`;
    img.replaceWith(span);
  }
}

async function typeset(el: Element): Promise<void> {
  if (!hasMath(el) || !mathReady) return;
  await mathReady;
  const m = mj();
  if (!m?.typesetPromise) return;
  try {
    await m.typesetPromise([el]);
  } catch (e) {
    send({ t: "error", message: `MathJax: ${String(e)}` });
  }
}

function clearMath(el: Element): void {
  try {
    mj()?.typesetClear?.([el]);
  } catch {
    /* MathJax not loaded */
  }
}

// ------------------------------------------------------------------------------------------ rendering

/** Re-creates <script> elements so they run (innerHTML does not run them), in order, like Anki's reviewer. */
async function runScripts(container: Element): Promise<void> {
  for (const old of Array.from(container.querySelectorAll("script"))) {
    const s = document.createElement("script");
    for (const a of Array.from(old.attributes)) s.setAttribute(a.name, a.value);
    s.textContent = old.textContent;
    const loaded = s.src ? new Promise<void>((r) => ((s.onload = () => r()), (s.onerror = () => r()))) : null;
    old.replaceWith(s);
    if (loaded) await loaded;
  }
}

function applyTheme(): void {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v);
  root.classList.toggle("dark", theme.dark);
  for (const c of ["nightMode", "night_mode"]) document.body.classList.toggle(c, theme.dark);
}

function bodyClasses(card: ShowCard, side: "question" | "answer"): string {
  const night = theme.dark ? " nightMode night_mode" : "";
  if (card.mode === "interactive") return `wg wg-interactive ${card.cardClass}${night}`;
  if (card.mode === "original") return `${card.cardClass}${night}`;
  const flags = `${layout.centered ? " wg-center" : ""}${layout.shortPrompt ? " wg-short" : ""}${layout.promptHeading ? " wg-qa" : ""}`;
  return `wg ${side === "question" ? "wg-q" : "wg-a"}${night}${flags}`;
}

/** Wengu mode: wraps the question above `<hr id=answer>` in `.wg-front` and the answer below it in `.wg-back`. */
function structureCard(root: ParentNode): void {
  const kids = Array.from(root.childNodes);
  const hr = kids.findIndex((n) => n instanceof HTMLHRElement && n.id === "answer");
  const front = document.createElement("div");
  front.className = "wg-front";
  front.append(...(hr < 0 ? kids : kids.slice(0, hr)));
  root.insertBefore(front, root.firstChild);
  if (hr >= 0) {
    const backNodes = kids.slice(hr + 1);
    if (backNodes.length) {
      const back = document.createElement("div");
      back.className = "wg-back";
      back.append(...backNodes);
      root.append(back);
    }
  }
}

function applyEmphasis(root: ParentNode, map: Record<string, string[]>): void {
  for (const [cls, add] of Object.entries(map)) {
    for (const el of Array.from(root.querySelectorAll(`.${CSS.escape(cls)}`))) el.classList.add(...add);
  }
}

function afterPaint(): Promise<void> {
  // The task after the next animation frame runs once that frame has been painted.
  return new Promise((r) => raf(() => setTimeout(r, 0)));
}

// Use the browser's parsed declarations so shorthand, !important, inline text and
// nested @media rules get the same treatment. Keep positioning and visibility intact.
function readerType(style: CSSStyleDeclaration) {
  if (style.fontSize === "0px" || style.fontSize === "0em") return;
  for (const property of ["font-family", "font-size", "letter-spacing", "line-height", "text-shadow"]) {
    style.removeProperty(property);
  }
}

function styleTemplate(rules: CSSRuleList) {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule && !/::?(before|after)|\b(icon|symbols?|mathjax|katex|svg)\b/i.test(rule.selectorText)) {
      readerType(rule.style);
    }
    if (rule instanceof CSSGroupingRule) styleTemplate(rule.cssRules);
  }
}

async function renderTemplate(card: ShowCard, html: string) {
  qa.innerHTML = withMedia(html);
  if (card.mode === "interactive") {
    for (const sheet of qa.querySelectorAll("style")) {
      if (sheet.sheet) styleTemplate(sheet.sheet.cssRules);
    }
    for (const el of qa.querySelectorAll<HTMLElement>("[style],font")) {
      if (el.closest("svg, math, .katex, .icon, [aria-hidden=true]")) continue;
      readerType(el.style);
      if (el.tagName === "FONT") {
        el.removeAttribute("face");
        el.removeAttribute("size");
      }
    }
  }
  latexFallback(qa);
  await runScripts(qa);
}

async function show(card: ShowCard): Promise<void> {
  current = card;
  revealed = card.side === "answer";
  document.documentElement.style.cursor = card.tapToReveal && !revealed ? "pointer" : "";
  addMedia(card.media);
  clearMath(qa);
  window.scrollTo(0, 0);
  if (card.mode !== "wengu") {
    modeStyle.textContent = card.mode === "interactive" ? WENGU_CSS : ORIGINAL_CSS;
    deckStyle.textContent = withMedia(card.css);
    if (card.mode === "interactive" && deckStyle.sheet) styleTemplate(deckStyle.sheet.cssRules);
    qa.className = card.mode === "interactive" ? "wg-card" : "";
    if (card.mode === "interactive") qa.dir = card.rtl ? "rtl" : "auto";
    else qa.removeAttribute("dir");
    stash.replaceChildren();
  } else {
    modeStyle.textContent = WENGU_CSS;
    deckStyle.textContent = "";
    qa.className = "wg-card";
    qa.dir = card.rtl ? "rtl" : "auto";
  }
  document.body.className = bodyClasses(card, card.side);
  const html = card.side === "question" ? card.question : card.answer;
  qa.style.visibility = "hidden";
  if (card.mode !== "wengu") {
    await renderTemplate(card, html);
  } else {
    const frag = cleanHtml(withMedia(html), { restyle: true });
    applyEmphasis(frag, card.emphasis);
    structureCard(frag);
    qa.replaceChildren(frag);
    latexFallback(qa);
    if (card.side === "question") {
      // Prepare the answer side now so revealing it is a node swap, and classify layout using both sides.
      clearMath(stash);
      const answerFrag = cleanHtml(withMedia(card.answer), { restyle: true });
      applyEmphasis(answerFrag, card.emphasis);
      structureCard(answerFrag);
      stash.replaceChildren(answerFrag);
      latexFallback(stash);
      const frontEl = qa.querySelector(".wg-front");
      const backEl = stash.querySelector(".wg-back");
      const answerSideEl = backEl ?? (card.answer !== card.question ? stash.querySelector(".wg-front") : null);
      layout = decideCardLayout(extractSideMetrics(frontEl), answerSideEl ? extractSideMetrics(answerSideEl) : null, !!backEl);
      answerStash = typeset(stash);
    } else {
      const backEl = qa.querySelector(".wg-back");
      let frontEl = qa.querySelector(".wg-front");
      let answerSideEl = backEl;
      if (!backEl && card.answer !== card.question) {
        const qFrag = cleanHtml(withMedia(card.question), { restyle: true });
        applyEmphasis(qFrag, card.emphasis);
        structureCard(qFrag);
        frontEl = qFrag.querySelector(".wg-front");
        answerSideEl = qa.querySelector(".wg-front");
      }
      layout = decideCardLayout(extractSideMetrics(frontEl), answerSideEl ? extractSideMetrics(answerSideEl) : null, !!backEl);
    }
    document.body.className = bodyClasses(card, card.side);
  }
  if (card.side === "answer") {
    for (const el of Array.from(qa.querySelectorAll(".wg-typeans-result"))) el.innerHTML = card.typeCompare ?? "";
  }
  await typeset(qa);
  // The answer may have been requested while this side was still rendering: the reveal takes over from here.
  if (current !== card || (revealed && card.side === "question")) return;
  qa.style.visibility = "";
  const input = qa.querySelector<HTMLInputElement>("#typeans");
  if (input && card.side === "question") input.focus({ preventScroll: true });
  await afterPaint();
  if (current === card && !(revealed && card.side === "question")) send({ t: "shown", seq: card.seq, side: card.side });
}

async function reveal(seq: number, typeCompare: string | null): Promise<void> {
  const card = current;
  if (!card || card.seq !== seq) return;
  revealed = true;
  document.documentElement.style.cursor = "";
  document.body.className = bodyClasses(card, "answer");
  clearMath(qa);
  if (card.mode === "wengu") {
    await answerStash;
    if (current !== card) return;
    qa.replaceChildren(...Array.from(stash.childNodes));
  } else {
    qa.style.visibility = "hidden";
    await renderTemplate(card, card.answer);
    await typeset(qa);
    if (current !== card) return;
    qa.style.visibility = "";
  }
  for (const el of Array.from(qa.querySelectorAll(".wg-typeans-result"))) el.innerHTML = typeCompare ?? "";
  const hr = qa.querySelector("hr#answer");
  const back = qa.querySelector(".wg-back");
  if (back && card.mode === "wengu") back.classList.add("wg-reveal");
  if (hr instanceof HTMLElement) {
    const top = hr.getBoundingClientRect().top;
    if (top > window.innerHeight * 0.6) window.scrollTo({ top: window.scrollY + top - 24 });
  }
  await afterPaint();
  if (current === card) send({ t: "shown", seq, side: "answer" });
}


function handle(m: HostToFrame): void {
  switch (m.t) {
    case "show":
      void show(m);
      break;
    case "reveal":
      void reveal(m.seq, m.typeCompare);
      break;
    case "theme":
      theme = m.theme;
      applyTheme();
      if (current) document.body.className = bodyClasses(current, document.body.classList.contains("wg-a") ? "answer" : "question");
      break;
    case "mathjax":
      loadMathJax(m.code);
      break;
    case "clear":
      current = null;
      clearMath(qa);
      qa.replaceChildren();
      stash.replaceChildren();
      break;
    case "readText":
      // Only the rendered side. The off-screen answer stash and the note fields stay private.
      if (current?.seq === m.seq && m.side === (revealed ? "answer" : "question")) {
        const text = qa.checkVisibility({ visibilityProperty: true }) ? qa.innerText : "";
        send({ t: "cardText", seq: m.seq, id: m.id, text: text.slice(0, maxCardText) });
      }
      break;
    case "focusType":
      qa.querySelector<HTMLInputElement>("#typeans")?.focus();
      break;
  }
}

window.addEventListener("message", function init(ev: MessageEvent) {
  const data = apply(getData, ev, []) as { t?: string } | null;
  const port = (apply(getPorts, ev, []) as readonly MessagePort[])[0];
  if (apply(getSource, ev, []) !== window.parent || !data || data.t !== "wengu-init" || !port) return;
  window.removeEventListener("message", init);
  send = (m) => apply(portPost, port, [m]);
  // A deck script that patches MessageEvent.prototype.data would otherwise get each event, and through it the port.
  port.onmessage = (e: MessageEvent) => handle(apply(getData, e, []) as HostToFrame);
  send({ t: "ready" });
});

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup, { once: true });
else setup();
