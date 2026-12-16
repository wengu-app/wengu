import type { Id } from "@wengu/core";

type NoteDraft = { fields: string[]; tags: string; noteTypeId: Id; guid: string; modifiedAt: number };
type CardDraft = { ntId: Id; deckId: Id | null; fields: string[]; tags: string[]; tagDraft: string };

const strings = (x: unknown) => Array.isArray(x) && x.every(s => typeof s === "string");

// Each write touches just the current draft. The database lock grants one writer
// per profile. Neither credentials nor unsaved content travel with sync or export.
function draftStore<K extends Id | null, V>(prefix: string, valid: (v: V) => boolean) {
  const cache = new Map<K, V>();
  const volatile = new Set<K>();
  const key = (id: K) => prefix + (id ?? "global");
  function get(id: K) {
    if (cache.has(id)) return cache.get(id);
    try {
      const raw = localStorage.getItem(key(id));
      if (raw) {
        const value: V = JSON.parse(raw);
        if (value && valid(value)) cache.set(id, value);
      }
    } catch { /* Unavailable storage or a malformed entry must not block opening a note. */ }
    return cache.get(id);
  }
  return {
    get,
    has: (id: K) => get(id) !== undefined,
    get unsaved() { return volatile.size > 0; },
    set(id: K, value: V) {
      cache.set(id, value);
      try {
        localStorage.setItem(key(id), JSON.stringify(value));
        volatile.delete(id);
        return true;
      } catch {
        volatile.add(id);
        return false;
      }
    },
    delete(id: K) {
      cache.delete(id);
      volatile.delete(id);
      try { localStorage.removeItem(key(id)); } catch { /* Memory-only draft */ }
    },
  };
}

export function createDrafts(space: string | undefined) {
  const prefix = "wengu.draft.v1." + (space ?? "local") + ".";
  return {
    notes: draftStore<Id, NoteDraft>(prefix + "note.", d =>
      Number.isSafeInteger(d.noteTypeId) && typeof d.guid === "string" && Number.isFinite(d.modifiedAt) &&
      strings(d.fields) && typeof d.tags === "string"),
    cards: draftStore<Id | null, CardDraft>(prefix + "card.", d =>
      Number.isSafeInteger(d.ntId) && (d.deckId === null || Number.isSafeInteger(d.deckId)) &&
      strings(d.fields) && strings(d.tags) && typeof d.tagDraft === "string"),
  };
}
