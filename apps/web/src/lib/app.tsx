/** App-wide state: the database client, note types, media, and the global dialogs and toasts. */
import { createContext, useCallback, useContext, useEffect, useMemo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CollectionInfo, Id, NoteType, WenguClient } from "@wengu/core";

import type { MessageKey, Translate } from "./i18n.ts";
import { profile } from "./account.ts";
import { createDrafts } from "./drafts.ts";
import { MediaCache } from "./media.ts";
import { analyseNoteType, type NoteTypeAnalysis } from "./renderMode.ts";

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
  /** A second button, shown before `action`. */
  secondary?: { label: string; run: () => void };
}

export interface AppContextValue {
  drafts: ReturnType<typeof createDrafts>;
  db: WenguClient;
  media: MediaCache;
  info: CollectionInfo;
  noteTypes: NoteType[];
  noteType(id: Id): NoteType | undefined;
  analysis(id: Id): NoteTypeAnalysis;
  /** Bumped whenever collection data changes (screens refetch). */
  version: number;
  /** Call after any change to the collection. `structure`: note types or media may have changed too. */
  changed(structure?: boolean): Promise<void>;
  toast(message: string, action?: Toast["action"], secondary?: Toast["secondary"]): void;
  openImport(file?: File): void;
  openExport(deckId?: Id): void;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppProvider");
  return v;
}

const SAFE: NoteTypeAnalysis = { safe: true, reasons: [] };

export function AppProvider(props: {
  db: WenguClient;
  children: ReactNode;
  onImport(file?: File): void;
  onExport(deckId?: Id): void;
  toasts: (t: Toast[]) => void;
}) {
  const { db } = props;
  const drafts = useMemo(() => createDrafts(profile?.space), [db]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!drafts.notes.unsaved && !drafts.cards.unsaved) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts]);
  const media = useMemo(() => new MediaCache(db), [db]);
  const [info, setInfo] = useState<CollectionInfo>(db.opened);
  const [noteTypes, setNoteTypes] = useState<NoteType[]>([]);
  const [version, setVersion] = useState(0);
  const analyses = useRef(new Map<string, NoteTypeAnalysis>());
  const toastList = useRef<Toast[]>([]);
  const nextToast = useRef(1);
  const propsRef = useRef(props);
  propsRef.current = props;

  const loadNoteTypes = useCallback(async () => setNoteTypes(await db.listNoteTypes()), [db]);
  useEffect(() => {
    void loadNoteTypes();
  }, [loadNoteTypes]);

  const byId = useMemo(() => new Map(noteTypes.map((n) => [n.id, n])), [noteTypes]);

  const changed = useCallback(
    async (structure = false) => {
      if (structure) {
        media.invalidate();
        await loadNoteTypes();
      }
      setInfo(await db.info());
      setVersion((v) => v + 1);
    },
    [db, media, loadNoteTypes],
  );

  const toast = useCallback(
    (message: string, action?: Toast["action"], secondary?: Toast["secondary"]) => {
      const id = nextToast.current++;
      const dismiss = () => {
        toastList.current = toastList.current.filter((x) => x.id !== id);
        propsRef.current.toasts(toastList.current);
      };
      const t: Toast = {
        id,
        message,
        ...(action ? { action: { label: action.label, run: () => (dismiss(), action.run()) } } : {}),
        ...(secondary ? { secondary: { label: secondary.label, run: () => (dismiss(), secondary.run()) } } : {}),
      };
      toastList.current = [...toastList.current.slice(-2), t];
      propsRef.current.toasts(toastList.current);
      setTimeout(dismiss, action ? 6000 : 3200);
    },
    [],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      db,
      drafts,
      media,
      info,
      noteTypes,
      noteType: (id) => byId.get(id),
      analysis: (id) => {
        const nt = byId.get(id);
        if (!nt) return SAFE;
        const key = `${nt.id}:${nt.modifiedAt}`;
        let a = analyses.current.get(key);
        if (!a) analyses.current.set(key, (a = analyseNoteType(nt)));
        return a;
      },
      version,
      changed,
      toast,
      openImport: (f) => propsRef.current.onImport(f),
      openExport: (d) => propsRef.current.onExport(d),
    }),
    [db, drafts, media, info, noteTypes, byId, version, changed, toast],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

// ------------------------------------------------------------------------------------------ hash routing

export type Route =
  | { name: "decks" }
  | { name: "deck"; deckId: Id }
  | { name: "review"; deckId: Id | null }
  | { name: "browse"; deckId: Id | null; noteId: Id | null }
  | { name: "make"; deckId: Id | null }
  | { name: "stats" }
  | { name: "settings" }
  | { name: "agent-review" };

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const q = new URLSearchParams(query);
  const num = (v: string | null) => (v && /^\d+$/.test(v) ? Number(v) : null);
  const parts = path.split("/").filter(Boolean);
  switch (parts[0]) {
    case "deck": {
      const id = num(parts[1] ?? null);
      return id === null ? { name: "decks" } : { name: "deck", deckId: id };
    }
    case "review":
      return { name: "review", deckId: num(parts[1] ?? null) };
    case "browse":
      return { name: "browse", deckId: num(q.get("deck")), noteId: num(q.get("note")) };
    case "make":
      return { name: "make", deckId: num(q.get("deck")) };
    case "stats":
      return { name: "stats" };
    case "settings":
      return { name: "settings" };
    case "agent-review":
      return { name: "agent-review" };
    default:
      return { name: "decks" };
  }
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case "decks":
      return "#/";
    case "deck":
      return `#/deck/${r.deckId}`;
    case "review":
      return `#/review${r.deckId !== null ? "/" + r.deckId : ""}`;
    case "browse": {
      const q = new URLSearchParams();
      if (r.deckId !== null) q.set("deck", String(r.deckId));
      if (r.noteId !== null) q.set("note", String(r.noteId));
      const s = q.toString();
      return `#/browse${s ? "?" + s : ""}`;
    }
    case "make":
      return `#/make${r.deckId !== null ? "?deck=" + r.deckId : ""}`;
    case "stats":
      return "#/stats";
    case "settings":
      return "#/settings";
    case "agent-review":
      return "#/agent-review";
  }
}

export function navigate(r: Route, replace = false): void {
  const h = routeHash(r);
  if (!replace) {
    location.hash = h;
    return;
  }
  history.replaceState({ from: history.state?.from, entry: crypto.randomUUID() }, "", h);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

// Hash links create a fresh history entry. Attach the actual source to that entry, including
// account screens (which intentionally aren't collection routes). Back/Forward restores it.
let previousHash = location.hash || "#/";
function ensureEntry(from: string | null): string {
  if (!history.state?.entry) history.replaceState({ from, entry: crypto.randomUUID() }, "");
  return history.state.entry;
}
ensureEntry(null);
window.addEventListener("hashchange", () => {
  ensureEntry(previousHash);
  previousHash = location.hash || "#/";
});

/** The deck that "Add cards" (A or the top bar) starts in. Screens with a deck in view set it; null is the default. */
export const makeTarget: { deckId: Id | null } = { deckId: null };

/** Use the same history source as goBack, including the fallback for a deep link. */
export function backLabel(t: Translate, welcome = false): string {
  const from: string = history.state?.from ?? "#/";
  // "Back to statistics" in English, "返回统计" in Chinese.
  const latin = /^[A-Za-z]/.test(t("back.to", { name: "" }));
  const to = (key: MessageKey) => t("back.to", { name: latin ? lowerFirst(t(key)) : t(key) });
  if (from === "#/login") return to("back.signin");
  if (from === "#/register") return to("back.register");
  if (from === "#/server") return to("back.server");
  const source = parseRoute(from);
  switch (source.name) {
    case "decks": return welcome ? to("back.start") : t("review.exit");
    case "deck": return to("back.deck");
    case "browse": return to(source.noteId === null ? "browse.back" : "back.note");
    case "make": return to("nav.make");
    case "stats": return to("nav.stats");
    case "settings": return to("nav.settings");
    case "review": return to("back.review");
    case "agent-review": return to("agentReview.title");
  }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function goBack(): void {
  if (history.state?.from) history.back();
  else navigate({ name: "decks" }, true);
}

// Keep transient data out of the persistent history and avoid calling replaceState on every scroll.
const pages = new Map<string, { top: number; browse?: unknown; focus?: string }>();
export function currentPage() {
  // Browsers may clear state on same-fragment navigation without sending hashchange.
  const key = ensureEntry(previousHash === location.hash ? null : previousHash);
  if (!pages.has(key)) {
    if (pages.size >= 100) pages.delete(pages.keys().next().value!);
    pages.set(key, { top: 0 });
  }
  return pages.get(key)!;
}

/** Restore the viewport and the control that opened a detail page, after async collection data has arrived. */
export function usePageScroll(ready: boolean) {
  useLayoutEffect(() => {
    const element = document.getElementById("main");
    if (!element || !ready) return;
    const page = currentPage();
    element.scrollTop = page.top;
    if (page.focus) element.querySelector<HTMLElement>(page.focus)?.focus({ preventScroll: true });
    const rememberControl = (event: Event) => {
      const control = (event.target as HTMLElement).closest<HTMLElement>("a[href],button[data-return-focus]");
      if (!control) return;
      const href = control.getAttribute("href");
      page.focus = href ? `a[href="${CSS.escape(href)}"]` : `button[data-return-focus="${CSS.escape(control.dataset.returnFocus!)}"]`;
    };
    element.addEventListener("focusin", rememberControl);
    element.addEventListener("click", rememberControl, true);
    const remember = () => { page.top = element.scrollTop; };
    element.addEventListener("scroll", remember);
    return () => {
      element.removeEventListener("scroll", remember);
      element.removeEventListener("focusin", rememberControl);
      element.removeEventListener("click", rememberControl, true);
    };
  }, [ready]);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
