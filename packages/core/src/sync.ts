/** Wire format. Only the fixed tables below can be written by a peer. */
export const syncKeys = {
  collection: "key", note_types: "id", deck_presets: "id", decks: "id", tags: "name",
  knowledge_points: "id", review_items: "id", presentations: "id", revlog: "id", media: "name",
} as const;
export type SyncTable = keyof typeof syncKeys;
export type SyncRow = Record<string, string | number | null>;
export type Change = [SyncTable, string | number, SyncRow | null];
export interface SyncHead { space: string; rev: number; tip: string; mediaBytes?: number; upload?: { id: string; next: number } }
export interface SyncBatch { v: 1; space: string; base: number; parent: string; id: string; changes: Change[] }
export function mediaHashes(batch: SyncBatch): string[] {
  const hashes = new Set<string>();
  for (const [table, , row] of batch.changes) {
    if (table !== "media" || !row) continue;
    if (typeof row.hash !== "string" || !/^[a-f0-9]{64}$/.test(row.hash)) throw new Error("Invalid media hash");
    hashes.add(row.hash);
  }
  return [...hashes];
}

// The native JS engines do not require TextEncoder. Two million UTF-16 units
// take at most 6 MiB on the wire, even after escaping quotes in the envelope.
export function* commitBodies(batch: SyncBatch, head: SyncHead): Generator<string> {
  const raw = JSON.stringify(batch);
  const chunk = 2 << 20;
  if (head.mediaBytes === undefined || raw.length <= chunk) {
    yield raw;
    return;
  }
  const { id, space, base, parent } = batch;
  const next = head.upload?.id === id ? head.upload.next : 0;
  if (!Number.isSafeInteger(next) || next < 0 || next >= 128) throw Error("Invalid upload cursor");
  for (let start = 0, part = 0; start < raw.length; part++) {
    let end = Math.min(start + chunk, raw.length);
    const last = raw.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
    const more = end < raw.length;
    if (!more && part < next) throw Error("Invalid upload cursor");
    if (part >= next) yield JSON.stringify({ v: 2, id, space, base, parent, part, more, data: raw.slice(start, end) });
    start = end;
  }
}

export type MediaBlock = "mediaLimit" | "attachmentLarge";
// Probe first only when existing cloud files could make the difference.
// No PUT is sent if this import cannot fit. Aliases count once by SHA-256.
export function* checkMedia(batch: SyncBatch, head: SyncHead): Generator<string, MediaBlock | undefined, boolean> {
  if (head.mediaBytes === undefined) return;
  const sizes = new Map<string, number>();
  for (const [table, , row] of batch.changes) {
    if (table === "media" && row) sizes.set(String(row.hash), Number(row.size));
  }
  const limit = 100_000_000;
  const total = [...sizes.values()].reduce((a, b) => a + b, 0);
  if (total > limit) return "mediaLimit";
  for (const size of sizes.values()) if (size > 32 << 20) return "attachmentLarge";
  let used = head.mediaBytes;
  if (used + total > limit) {
    for (const [hash, size] of sizes) {
      if (!(yield hash)) used += size;
      if (used > limit) return "mediaLimit";
    }
  }
}
