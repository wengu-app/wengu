import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chatApis, isChatApi, validateApiConfig, type ChatApi, type ChatApiConfig, type ChatApiStatus } from "../../web/src/lib/reviewChat.ts";

interface SafeStorage {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(value: string): Buffer;
  decryptString(data: Buffer): string;
}

type Entry = ChatApiConfig & { revision: string };

// Keep the checksum inside the encrypted record. A damaged but parseable endpoint must never receive the key.
function checksum(entry: Entry) {
  return createHash("sha256").update(JSON.stringify(entry)).digest("hex");
}

/** Main process only. The only values suitable for IPC are the statuses returned by list() and save(). */
export class ReviewApiStore {
  private readonly session = new Map<ChatApi, Entry>();
  private readonly userData: string;
  private readonly storage: SafeStorage;

  constructor(userData: string, storage: SafeStorage) {
    this.userData = userData;
    this.storage = storage;
  }

  private encryptedStorage() {
    try {
      if (!this.storage.isEncryptionAvailable()) return false;
      if (process.platform !== "linux") return true;
      const backend = this.storage.getSelectedStorageBackend();
      return backend !== "basic_text" && backend !== "unknown";
    } catch { return false; }
  }

  private file(provider: ChatApi) {
    if (!isChatApi(provider)) throw new Error("apiRequest");
    return path.join(this.userData, "review-api-" + provider);
  }

  private status({ provider, model, baseUrl, revision }: Entry): ChatApiStatus {
    return { provider, model, ...(baseUrl && { baseUrl }), revision, sessionOnly: this.session.has(provider) };
  }

  list(): ChatApiStatus[] {
    const statuses: ChatApiStatus[] = [];
    for (const provider of Object.keys(chatApis) as ChatApi[]) {
      const entry = this.get(provider);
      if (entry) statuses.push(this.status(entry));
    }
    return statuses;
  }

  get(provider: ChatApi): Entry | undefined {
    const file = this.file(provider);
    const temporary = this.session.get(provider);
    if (temporary) return { ...temporary };
    try {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 65536 || !this.encryptedStorage()) return;
      const data = JSON.parse(this.storage.decryptString(readFileSync(file)));
      const config = validateApiConfig(data);
      if (config.provider !== provider || !config.key || typeof data.revision !== "string" ||
          !/^[a-f0-9]{32}$/.test(data.revision)) return;
      const entry = { ...config, revision: data.revision };
      if (data.checksum === checksum(entry)) return entry;
    } catch { /* An unreadable record cannot be used, even for a model-only edit. */ }
  }

  save(input: ChatApiConfig): ChatApiStatus {
    const config = validateApiConfig(input);
    const { provider } = config;
    if (config.key === "") {
      const previous = this.get(provider);
      if (!previous || previous.baseUrl !== config.baseUrl) throw new Error("apiKey");
      config.key = previous.key;
    }
    const entry = { ...config, revision: randomBytes(16).toString("hex") };
    if (this.encryptedStorage()) {
      const file = this.file(provider);
      const temp = file + "." + entry.revision + ".tmp";
      try {
        const encrypted = this.storage.encryptString(JSON.stringify({ ...entry, checksum: checksum(entry) }));
        writeFileSync(temp, encrypted, { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
      } catch {
        try { rmSync(temp, { force: true }); } catch { /* Do not expose filesystem errors. */ }
        throw new Error("apiStorage");
      }
      this.session.delete(provider);
    } else {
      // A replaced key must not come back when the OS key store becomes available again.
      this.remove(provider);
      this.session.set(provider, entry);
    }
    return this.status(entry);
  }

  remove(provider: ChatApi): void {
    const file = this.file(provider);
    try { rmSync(file, { force: true }); } catch { throw new Error("apiStorage"); }
    this.session.delete(provider);
  }
}
