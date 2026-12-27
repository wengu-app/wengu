import {
  isChatApi, validateApiConfig, type ChatApi, type ChatApiConfig, type ChatApiStatus,
} from "./reviewChat.ts";

type Connection = Omit<ChatApiStatus, "sessionOnly">;
type Saved = Connection & { wrappingKey: CryptoKey; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer };
const encode = new TextEncoder();

// A separate IndexedDB database for each offline profile. No records in the collection, exports or sync.
async function request<T>(space: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("wengu.review-api." + space, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("apis", { keyPath: "provider" });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("apis", mode);
      const operation = run(tx.objectStore("apis"));
      // A successful put can still be rolled back, e.g. when the storage quota is exceeded.
      tx.oncomplete = () => resolve(operation.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Authenticate the destination too. A changed URL must never receive a previously saved key.
function binding(space: string, { provider, model, baseUrl, revision }: Connection) {
  return encode.encode(JSON.stringify([space, provider, model, baseUrl, revision]));
}

export async function listBrowserApis(space: string): Promise<ChatApiStatus[]> {
  const records = await request<Saved[]>(space, "readonly", store => store.getAll());
  return records.flatMap(({ provider, model, baseUrl, revision }) => {
    if (!isChatApi(provider) || typeof model !== "string" || typeof revision !== "string" ||
        (baseUrl !== undefined && typeof baseUrl !== "string")) return [];
    return [{ provider, model, baseUrl, revision, sessionOnly: false }];
  });
}

export async function readBrowserApi(space: string, provider: ChatApi, revision?: string): Promise<ChatApiConfig> {
  const entry = await request<Saved | undefined>(space, "readonly", store => store.get(provider));
  if (!entry || entry.provider !== provider || (revision !== undefined && entry.revision !== revision)) throw new Error("apiChanged");
  const bytes = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: entry.iv, additionalData: binding(space, entry),
  }, entry.wrappingKey, entry.ciphertext);
  const config = validateApiConfig({ ...entry, key: new TextDecoder().decode(bytes) });
  if (!config.key || (config.baseUrl && new URL(config.baseUrl).origin === location.origin)) throw new Error("apiStorage");
  return config;
}

export async function saveBrowserApi(space: string, input: ChatApiConfig) {
  const config = validateApiConfig(input);
  const { provider, model, baseUrl } = config;
  if (baseUrl && new URL(baseUrl).origin === location.origin) throw new Error("apiUrl");
  if (!config.key) {
    const previous = await readBrowserApi(space, provider);
    if (baseUrl !== previous.baseUrl) throw new Error("apiKey");
    config.key = previous.key;
  }
  const connection = { provider, model, baseUrl, revision: crypto.randomUUID() };
  const wrappingKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData: binding(space, connection),
  }, wrappingKey, encode.encode(config.key));
  const record: Saved = { ...connection, wrappingKey, iv, ciphertext };
  await request(space, "readwrite", store => store.put(record));
}

export async function removeBrowserApi(space: string, provider: ChatApi) {
  await request(space, "readwrite", store => store.delete(provider));
}
