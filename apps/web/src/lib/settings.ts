/**
 * App preferences, kept per device in localStorage (the collection itself is in OPFS). Reading and writing are
 * wrapped so a blocked or full storage never breaks the app; it then falls back to defaults for this session.
 */
import { useSyncExternalStore } from "react";
import { maxCardText, type ChatProvider } from "./reviewChat.ts";

export type ThemePref = "system" | "light" | "dark";
export type LangPref = "system" | "zh" | "en";
/** Only the standalone native reader accepts a template mode override. */
export type RenderDefault = "auto" | "original";
export type NoteTypeMode = "auto" | "wengu" | "original";

export interface Settings {
  theme: ThemePref;
  lang: LangPref;
  cardSize: "regular" | "large" | "larger";
  autoplay: boolean;
  /** Show next-interval previews on rating buttons during review. */
  showIntervals: boolean;
  /** Collapsed decks in the deck list (id as string). */
  collapsedDecks: Record<string, boolean>;
  /** Review chat is outbound, independent of the collection's incoming MCP permissions. */
  chatEnabled: boolean;
  chatWidth: number | null;
  chatAgent: ChatProvider | null;
  chatCardLimit: number;
  chatInstructions: string;
  chatSendKey: "enter" | "modEnter";
  /** Desktop: local agents may read and write the collection through MCP. */
  agentAccess: boolean;
  /** Desktop: notes an agent adds wait for the user's review ("ask") or go straight into study ("auto"). */
  agentReview: "ask" | "auto";
}

const KEY = "wengu.settings.v1";

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  lang: "system",
  cardSize: "regular",
  autoplay: true,
  showIntervals: true,
  collapsedDecks: {},
  chatEnabled: true,
  chatWidth: null,
  chatAgent: null,
  chatCardLimit: maxCardText,
  chatInstructions: "",
  chatSendKey: "enter",
  agentAccess: false,
  agentReview: "ask",
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_SETTINGS;
}

let state: Settings = load();
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  return state;
}

export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): void {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* keep in memory */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

// ------------------------------------------------------------------------------------------ system preferences

const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

function subscribeDark(l: () => void): () => void {
  darkQuery?.addEventListener("change", l);
  return () => darkQuery?.removeEventListener("change", l);
}

export function useSystemDark(): boolean {
  return useSyncExternalStore(subscribeDark, () => darkQuery?.matches ?? false, () => false);
}

export function useIsDark(): boolean {
  const s = useSettings();
  const sys = useSystemDark();
  return s.theme === "dark" || (s.theme === "system" && sys);
}
