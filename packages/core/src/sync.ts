/** Wire format. Only the fixed tables below can be written by a peer. */
export const syncKeys = {
  collection: "key", note_types: "id", deck_presets: "id", decks: "id", tags: "name",
  knowledge_points: "id", review_items: "id", presentations: "id", revlog: "id", media: "name",
} as const;
export type SyncTable = keyof typeof syncKeys;
export type SyncRow = Record<string, string | number | null>;
export type Change = [SyncTable, string | number, SyncRow | null];
export interface SyncHead { space: string; rev: number; tip: string }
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
