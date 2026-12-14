import { checkMedia, commitBodies, type MediaBlock, mediaHashes, type SyncBatch, type SyncHead, type WenguClient } from "@wengu/core";
import { useEffect, useSyncExternalStore } from "react";
import { useApp, useRoute } from "./app.tsx";
import { host } from "./desktop.ts";
import { officialOrigin, type Connection, type SyncRequest } from "./syncTransport.ts";
import { hosted, profile, restoredKey, sessionExpired, startedKey } from "./account.ts";
import { liveSync } from "./liveSync.ts";

const key = "wengu.sync.v1";
function load(): Connection | null {
  if (profile) return { server: host.shell ? officialOrigin : location.origin, space: profile.space };
  if (hosted) return null;
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; }
}
type Status = "idle" | "busy" | "done" | "offline" | "auth" | "conflict" | "history" | "error" | "both" | "waiting" | "large" | "attachmentLarge" | "quota" | "limited" | MediaBlock;
const initial = load();
let state = { config: initial, status: "idle" as Status, time: 0, rev: -1, mediaBytes: undefined as number | undefined,
  restoring: false };

// A partial first download can already contain cards. Keep the gate until all batches are applied.
export function prepareSync(db: WenguClient) {
  if (!initial) return;
  const marker = restoredKey(initial.space ?? initial.server);
  const saved = localStorage.getItem(marker);
  const { decks, knowledgePoints } = db.opened.counts;
  state.restoring = saved === "pending" || (!saved && !decks && !knowledgePoints);
  if (state.restoring) localStorage.setItem(marker, "pending");
}
const listeners = new Set<() => void>();
function set(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const useSyncState = () => useSyncExternalStore(subscribe, () => state);
export function disconnect() {
  localStorage.removeItem(key);
  set({ config: null, status: "idle", time: 0, restoring: false, rev: -1 });
}

const decoder = new TextDecoder();
async function request(config: Connection, path: string, method: SyncRequest["method"] = "GET", body?: string | Uint8Array) {
  const result = await host.request({ ...config, method, path, body });
  if (result.status === 401) throw new Error("auth");
  if (result.status === 429) throw new Error("limited");
  if (result.status === 507) throw new Error(decoder.decode(result.bytes).trim() === "media_limit" ? "mediaLimit" : "quota");
  if (result.status === 413) throw new Error(path.startsWith("blobs/") ? "attachmentLarge" : "large");
  if (result.status === 409 && method === "POST" || result.status === 404 && method === "HEAD") return null;
  if (result.status < 200 || result.status >= 300) throw new Error("Sync failed");
  return result.bytes;
}
async function get<T>(config: Connection, path: string): Promise<T> {
  return JSON.parse(decoder.decode((await request(config, path))!));
}

async function media(db: WenguClient, config: Connection, batch: SyncBatch, upload: boolean, checked?: Map<string, boolean>) {
  const hashes = mediaHashes(batch);
  let added = 0;
  // Bound the number of simultaneous reads of large attachments.
  const copy = async () => {
    for (let hash = hashes.pop(); hash; hash = hashes.pop()) {
      const path = "blobs/" + hash;
      if (upload && (checked?.get(hash) ?? (await request(config, path, "HEAD")) !== null)) continue;
      const data = await db.syncBlob(hash);
      if (upload) {
        if (!data) throw new Error("Missing media");
        const size = data.byteLength;
        await request(config, path, "PUT", data);
        added += size;
      } else if (!data) await db.syncBlob(hash, (await request(config, path))!);
    }
  };
  await Promise.all([copy(), copy(), copy()]);
  return added;
}

const editing = () => /^#\/(review|make|browse)(\/|\?|$)/.test(location.hash) || !!document.querySelector("dialog[open]");
// A notification can arrive between GET head and the end of a local commit.
// Coalesce pending work, and ignore our own echo once that commit is applied.
const applied = new WeakMap<Connection, number>();
let pendingRevision: number | undefined;
let pendingLocal = false;

export async function checkEmptyAccount(db: WenguClient, changed: (structure: boolean) => Promise<void>) {
  return !!profile && !!await synchronize(db, changed) && state.rev === 0;
}

export async function synchronize(db: WenguClient, changed: (structure: boolean) => Promise<void>, config = state.config) {
  if (!config) return;
  if (state.status === "busy") {
    if (config === state.config) pendingLocal = true;
    return;
  }
  set({ status: "busy" });
  let refresh = false;
  try {
    retry: for (let attempt = 0; attempt < 5; attempt++) {
      const head = await get<SyncHead>(config, "head");
      const cursor = await db.syncStart(head);
      set({ mediaBytes: head.mediaBytes });
      if (config !== state.config) {
        localStorage.setItem(key, JSON.stringify(config));
        if (head.rev > cursor.rev) localStorage.setItem(restoredKey(config.server), "pending");
        set({ config, restoring: head.rev > cursor.rev });
      }
      for (let rev = cursor.rev + 1; rev <= head.rev; rev++) {
        const batch = await get<SyncBatch>(config, "commits/" + rev);
        if (batch.base !== rev - 1 || rev === head.rev && batch.id !== head.tip) throw new Error("Sync history mismatch");
        await media(db, config, batch, false);
        // Don't replace the active card or the note underneath an editor.
        if (!state.restoring && editing()) return set({ status: "waiting" });
        if (await db.syncApply(batch)) refresh = true;
      }
      let outgoing = await db.syncPrepare();
      let blocked: MediaBlock | undefined;
      const checked = new Map<string, boolean>();
      if (outgoing) {
        const probe = checkMedia(outgoing, head);
        let step = probe.next();
        while (!step.done) {
          const present = await request(config, "blobs/" + step.value, "HEAD") !== null;
          checked.set(step.value, present);
          step = probe.next(present);
        }
        blocked = step.value;
        if (blocked) outgoing = await db.syncPrepare(outgoing.id);
      }
      if (outgoing) {
        const added = await media(db, config, outgoing, true, checked);
        if (head.mediaBytes !== undefined) set({ mediaBytes: head.mediaBytes + added });
        for (const body of commitBodies(outgoing, head)) {
          if (!await request(config, "commits", "POST", body)) continue retry;
        }
        await db.syncApply(outgoing);
      }
      applied.set(config, head.rev + (outgoing ? 1 : 0));
      if (refresh) { await changed(true); refresh = false; }
      localStorage.setItem(startedKey, "1");
      localStorage.setItem(restoredKey(config.space ?? config.server), "1");
      if (blocked) {
        set({ status: blocked, rev: applied.get(config)!, restoring: false });
        return false;
      }
      set({ status: "done", time: Date.now(), rev: applied.get(config)!, restoring: false });
      return true;
    }
    throw new Error("Sync conflict");
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (profile && message === "auth") {
      sessionExpired();
      return;
    }
    const status = message === "auth" || message === "large" || message === "attachmentLarge" || message === "quota" || message === "limited" || message === "mediaLimit" ? message :
      message.includes("Both collections") ? "both" :
      message.includes("history mismatch") ? "history" :
      /conflict|UNIQUE constraint/i.test(message) ? "conflict" :
      !navigator.onLine || /fetch|network|timeout/i.test(message) ? "offline" : "error";
    set({ status });
  } finally {
    const retry = pendingLocal || (pendingRevision !== undefined && pendingRevision !== applied.get(config));
    pendingLocal = false;
    pendingRevision = undefined;
    if (refresh) await changed(true);
    if (retry && config === state.config && state.status === "done") void synchronize(db, changed);
  }
}

export function useAutoSync() {
  const { db, changed, version } = useApp();
  const route = useRoute();
  const { config } = useSyncState();
  useEffect(() => {
    if (!config) return;
    const stop = liveSync(config, host.watch, (rev) => {
      if (rev !== undefined) {
        if (state.status === "busy") {
          pendingRevision = rev;
          return;
        }
        if (state.status === "done" && rev === applied.get(config)) return;
      }
      if (state.status !== "busy") void synchronize(db, changed);
    }, () => state.status === "offline" || state.status === "error");
    const onClose = () => {
      if (state.status === "waiting" && !editing()) void synchronize(db, changed);
    };
    document.addEventListener("close", onClose, true);
    return () => {
      stop();
      document.removeEventListener("close", onClose, true);
    };
  }, [config, db, changed]);
  useEffect(() => {
    if (!config) return;
    const timer = setTimeout(() => void synchronize(db, changed), 900);
    return () => clearTimeout(timer);
  }, [config, db, changed, version, route.name]);
}
