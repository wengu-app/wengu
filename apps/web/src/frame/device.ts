// Standalone card document for the native readers. No account, collection or
// native object is exposed here. Deck markup lives only in an opaque iframe.
import { ArtifactHost, checkArtifact,type LibraryBundle } from "@wengu/runtime";
import type { AnkiTemplatePresentation, NoteType, VisualPresentation } from "@wengu/core";
import { prepareCard } from "../lib/cardPrep.ts";
import { analyseNoteType } from "../lib/renderMode.ts";
import { compareAnswer } from "../lib/typeans.ts";
import { dark, light, frameVars } from "../lib/theme.ts";
import type { FrameToHost, HostToFrame } from "./protocol.ts";

declare const CARD_FRAME: string, MATH_JAX: string, VISUAL_FRAME:string,VISUAL_LIBS:LibraryBundle[];
declare const CARD_DATA: string;
const bytes = (data: string) => Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
const input: {
  template: AnkiTemplatePresentation;
  native?:boolean; files:Record<string,string>;tags:string[];
  visual?: VisualPresentation;
  noteType: NoteType;
  fields: string[];
  ord: number;
  media: Record<string, { mime: string; data?: string; hash?:string }>;
} = JSON.parse(new TextDecoder().decode(bytes(CARD_DATA)));
let night = matchMedia("(prefers-color-scheme:dark)").matches;
const root = document.querySelector("main")!;
const button = document.querySelector("button")!;
const media: Record<string, Blob> = Object.create(null);
const ios = (window as Window & {webkit?:{messageHandlers?:{artifact?:{postMessage:(data:string)=>void}}}}).webkit?.messageHandlers?.artifact;
let android:MessagePort|undefined;
let queued:string|undefined;
addEventListener("message",event=>{
  if (event.source || event.data!=="artifact-port" || android || !event.ports[0]) return;
  android=event.ports[0];
  if (queued) android.postMessage(queued);
});
function notify(data:unknown) {
  const json=JSON.stringify(data);
  if(ios)ios.postMessage(json);
  else if(android)android.postMessage(json);
  else queued=json;
}
async function resource(hash:string,mime:string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid asset");
  if (!input.native) return new Blob([bytes(input.files[hash]!)],{type:mime});
  const base=ios?"wengu-blob://card/":"https://localhost/blob/";
  const response=await fetch(base+hash,{credentials:"omit",cache:"no-store"});
  if(!response.ok)throw Error("Missing asset");
  const blob=await response.blob();
  return blob.slice(0,blob.size,mime);
}
let port: MessagePort | undefined;
let visual:ArtifactHost|undefined,frameUrl="";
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
function setNight(value:boolean) {
  night=value;
  visual?.setTheme(night?"dark":"light");
  post({t:"theme",theme:{dark:night,vars:frameVars(night?dark:light)}});
}
Object.assign(window, { reveal, setNight });
function textCard() {
  visual?.destroy();
  if(frameUrl)URL.revokeObjectURL(frameUrl);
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
async function mount(){
  await Promise.all(Object.entries(input.media).map(async ([key,v])=>{
    try {media[key]=v.hash?await resource(v.hash,v.mime):new Blob([bytes(v.data!)],{type:v.mime})}
    catch { /* Other media and the note remain usable offline. */ }
  }));
  const v=input.visual;
  if(!v)return textCard();
  const seed=String(Date.now());
  try {
    const html=await (await resource(v.entryHash,"text/html")).text();
    if(!html||!checkArtifact(html).ok)throw Error("Unavailable Artifact");
    const assets=Object.fromEntries(await Promise.all(Object.entries(v.assets).map(async ([name,a])=>{
      const blob=await resource(a.hash,a.mime);
      if(blob.size!==a.size)throw Error("Missing asset");
      return [name,blob];
    })));
    const libraries=v.libraries.map(id=>{
      const lib=VISUAL_LIBS.find(lib=>id===lib.id||id===lib.id+"@"+lib.version);
      if(!lib)throw Error("Unavailable library");
      return lib;
    });
    frameUrl=URL.createObjectURL(new Blob([VISUAL_FRAME],{type:"text/html"}));
    visual=new ArtifactHost({container:root,url:frameUrl,hostCspCheck:"off",timeoutMs:12000,
      artifact:{html,props:v.props,seed,theme:night?"dark":"light",phase:answer?"reveal":"question",context:"review",
        libraries,capabilities:v.capabilities,assets,
        note:{front:input.template.question,back:input.template.answer,ord:input.ord,tags:input.tags}},
      onEvent(event) {
        if(event.type==="ready")document.title=answer?"wengu-answer":"wengu-question";
        if(event.type==="phase")document.title=event.phase==="reveal"?"wengu-answer":"wengu-question";
        if(event.type==="reveal-request")document.title="wengu-reveal";
        if(event.type==="result" && !answer) {
          notify({...event.result,workId:v.workId,bundleId:v.bundleId,seed});
        }
        if(event.type==="error"||event.type==="killed")queueMicrotask(textCard);
      },
    });
    button.textContent="切换到文字";
    button.onclick=textCard;
  } catch { textCard(); }
}
void mount();
