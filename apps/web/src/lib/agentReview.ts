/**
 * Notes that local agents added and the user has not reviewed yet (Settings → Agents → review first).
 *
 * The notes themselves are in the collection, added with their cards suspended, so agents can still edit them or
 * attach visual cards and a lost list never loses data. This list only remembers which suspended notes came from an
 * agent and still wait for a decision. It is kept per device and library, like drafts, and does not sync.
 */
import type { Id, WenguClient } from "@wengu/core";
import { useCallback, useSyncExternalStore } from "react";

import { profile } from "./account.ts";
import { useApp } from "./app.tsx";
import { useT } from "./i18n.ts";

export interface PendingNote {
  id: Id;
  /** Display name of the agent that added it. */
  agent: string;
  /** Deck name when it was added. */
  deck: string;
  at: number;
}

const KEY = "wengu.agentReview.v1." + (profile?.space ?? "local");

function load(): PendingNote[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((p): p is PendingNote => !!p && Number.isSafeInteger(p.id) && typeof p.agent === "string" && typeof p.deck === "string") : [];
  } catch {
    return [];
  }
}

let pending: PendingNote[] = load();
const listeners = new Set<() => void>();

function save(next: PendingNote[]): void {
  pending = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* keep in memory */
  }
  for (const l of listeners) l();
}

export const getPending = (): PendingNote[] => pending;

/** Adds notes at the end of the queue, in the order the agent sent them. */
export function addPending(notes: PendingNote[]): void {
  const have = new Set(pending.map((p) => p.id));
  save([...pending, ...notes.filter((n) => !have.has(n.id))]);
}

export function removePending(ids: Iterable<Id>): void {
  const drop = new Set(ids);
  if (pending.some((p) => drop.has(p.id))) save(pending.filter((p) => !drop.has(p.id)));
}

/** Puts a note back at the front of the queue (undoing a decision). */
export function restorePending(note: PendingNote): void {
  save([note, ...pending.filter((p) => p.id !== note.id)]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePending(): PendingNote[] {
  return useSyncExternalStore(subscribe, getPending, getPending);
}

/**
 * Drops notes that no longer wait for review: deleted, or with every card unsuspended (e.g. in the note editor or on
 * another device). One search for notes with a suspended card, page by page.
 */
export async function reconcilePending(db: Pick<WenguClient, "search">): Promise<void> {
  if (!pending.length) return;
  // Only notes known before the search can be judged by it; ones an agent adds meanwhile stay.
  const before = pending.map((p) => p.id);
  const waiting = new Set<Id>();
  for (let offset = 0; ; ) {
    const page = await db.search({ state: "suspended", limit: 1000, offset });
    for (const r of page.rows) waiting.add(r.id);
    offset += page.rows.length;
    if (!page.rows.length || offset >= page.total) break;
  }
  removePending(before.filter((id) => !waiting.has(id)));
}

/** Notes kept in one step: what to put back if the step is undone. */
export interface KeptNotes {
  notes: PendingNote[];
  items: Id[];
}

/** Keeps notes: unsuspends all their cards and takes them off the list. */
export async function keepNotes(db: Pick<WenguClient, "getKnowledgePoint" | "setSuspended">, notes: PendingNote[]): Promise<KeptNotes> {
  const details = await Promise.all(notes.map((p) => db.getKnowledgePoint(p.id)));
  const items = details.flatMap((d) => d?.items.map((it) => it.id) ?? []);
  if (items.length) await db.setSuspended(items, false);
  removePending(notes.map((p) => p.id));
  return { notes, items };
}

/** Undoes `keepNotes`: suspends the cards again and puts the notes back at the front, in their order. */
export async function unkeepNotes(db: Pick<WenguClient, "setSuspended">, kept: KeptNotes): Promise<void> {
  if (kept.items.length) await db.setSuspended(kept.items, true);
  for (const note of [...kept.notes].reverse()) restorePending(note);
}

/** "Keep all" outside the picking page: keeps every waiting note and offers Undo in a toast. */
export function useKeepAll(): () => Promise<void> {
  const { db, changed, toast } = useApp();
  const t = useT();
  return useCallback(async () => {
    const notes = [...pending];
    if (!notes.length) return;
    const kept = await keepNotes(db, notes);
    await changed();
    toast(t("agentReview.kept", { n: notes.length }), {
      label: t("common.undo"),
      run: () => void unkeepNotes(db, kept).then(() => changed()),
    });
  }, [db, changed, toast, t]);
}
