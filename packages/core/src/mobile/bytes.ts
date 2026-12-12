import type { SqlDatabase } from "../db/driver.js";
import type { MediaStore } from "../media/store.js";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function encode(data: Uint8Array): string {
  const chunks: string[] = [];
  let part = "";
  for (let i = 0; i < data.length; i += 3) {
    const v = (data[i]! << 16) | ((data[i+1] ?? 0) << 8) | (data[i+2] ?? 0);
    part += alphabet[v >>> 18]! + alphabet[(v >>> 12) & 63]! +
      (i+1 < data.length ? alphabet[(v >>> 6) & 63] : "=") +
      (i+2 < data.length ? alphabet[v & 63] : "=");
    if (part.length >= 8192) { chunks.push(part); part = ""; }
  }
  return chunks.join("") + part;
}

const codes = new Int16Array(256).fill(-1);
for (let i = 0; i < 64; i++) codes[alphabet.charCodeAt(i)] = i;
export function decode(text: string): Uint8Array {
  const size = text.length;
  if (size % 4) throw Error("文件编码无效");
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array(size / 4 * 3 - padding);
  let pos = 0, bits = 0, value = 0;
  for (let i = 0; i < size - padding; i++) {
    const code = codes[text.charCodeAt(i)] ?? -1;
    if (code < 0) throw Error("文件编码无效");
    value = (value << 6) | code;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[pos++] = value >>> bits; }
  }
  return bytes;
}

// Blobs live outside the synchronized row set. Only the names and hashes in
// media participate in commits. Both native drivers support bound TEXT.
export class DeviceMedia implements MediaStore {
  readonly kind = "device";
  constructor(private db: SqlDatabase) {
    db.exec("CREATE TABLE IF NOT EXISTS device_blobs(hash TEXT PRIMARY KEY, content TEXT NOT NULL)");
  }
  async has(hash: string) { return !!this.db.value("SELECT 1 FROM device_blobs WHERE hash=?", [hash]); }
  async put(hash: string, data: Uint8Array) {
    this.db.run("INSERT OR IGNORE INTO device_blobs VALUES (?,?)", [hash, encode(data)]);
  }
  async bytes(hash: string) {
    const value = this.db.value("SELECT content FROM device_blobs WHERE hash=?", [hash]);
    return typeof value === "string" ? decode(value) : null;
  }
  async get(hash: string, type?: string) {
    const data = await this.bytes(hash);
    return data ? new Blob([data as Uint8Array<ArrayBuffer>], { type }) : null;
  }
  async delete(hash: string) { this.db.run("DELETE FROM device_blobs WHERE hash=?", [hash]); }
}
