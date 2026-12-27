import { test } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ReviewApiStore } from "../src/reviewApiStore.ts";
import type { ChatApi, ChatApiConfig } from "../../web/src/lib/reviewChat.ts";

// Opaque handles stand in for OS-encrypted bytes. No real key store, credentials or network.
class FakeStorage {
  available = true;
  backend = "gnome_libsecret";
  values = new Map<string, string>();
  isEncryptionAvailable() { return this.available; }
  getSelectedStorageBackend() { return this.backend; }
  encryptString(value: string) {
    const id = "handle-" + this.values.size;
    this.values.set(id, value);
    return Buffer.from(id);
  }
  decryptString(data: Buffer) {
    const value = this.values.get(data.toString());
    if (!value) throw new Error("unreadable record");
    return value;
  }
}

let dir: string;
let storage: FakeStorage;
let store: ReviewApiStore;
const custom: ChatApiConfig = { provider: "compatible", baseUrl: "https://example.test/v1", model: "部署一", key: "sample-key" };
const fixed: ChatApiConfig = { provider: "openai", model: "example-model", key: "second-key" };
test.beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "wengu-review-store-"));
  storage = new FakeStorage();
  store = new ReviewApiStore(dir, storage);
});
test.afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test("review API keys persist only inside encrypted records and are bound to their provider and endpoint", () => {
  const first = store.save(custom);
  const { revision } = first;
  assert.deepEqual(first, { provider: custom.provider, model: custom.model, baseUrl: custom.baseUrl, revision, sessionOnly: false });
  const file = path.join(dir, readdirSync(dir)[0]!);
  assert.equal(readFileSync(file, "utf8"), "handle-0");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  const reopened = new ReviewApiStore(dir, storage);
  assert.deepEqual(reopened.list(), [first]);
  assert.deepEqual(reopened.get("compatible"), { ...custom, revision });
  assert.throws(() => reopened.save({ ...fixed, key: "" }), { message: "apiKey" });
  for (const baseUrl of ["https://other.test/v1", "https://example.test/other"]) {
    assert.throws(() => reopened.save({ ...custom, key: "", baseUrl }), { message: "apiKey" });
  }
  const updated = reopened.save({ ...custom, baseUrl: custom.baseUrl + "/chat/completions", key: "", model: "部署二" });
  assert.notEqual(updated.revision, revision);
  assert.equal(reopened.get("compatible")?.key, custom.key);
  assert.equal(reopened.get("compatible")?.model, "部署二");
  assert.equal(readdirSync(dir).length, 1);
  reopened.remove("compatible");
  assert.deepEqual(reopened.list(), []);
  assert.deepEqual(readdirSync(dir), []);
});

test("review API storage rejects damaged or swapped records and redacts write failures", () => {
  const original = store.save(custom);
  const file = path.join(dir, readdirSync(dir)[0]!);
  store.save(fixed);
  const other = path.join(dir, readdirSync(dir).find(name => name !== path.basename(file))!);
  writeFileSync(other, readFileSync(file));
  assert.equal(store.get("openai"), undefined);
  storage.encryptString = () => { throw new Error(custom.key); };
  assert.throws(() => store.save({ ...custom, model: "changed" }), { message: "apiStorage" });
  assert.deepEqual(store.list(), [original]);
  const handle = readFileSync(file, "utf8");
  storage.values.set(handle, storage.values.get(handle)!.replace("example.test", "changed.test"));
  assert.equal(store.get("compatible"), undefined);
  assert.throws(() => store.save({ ...custom, key: "" }), { message: "apiKey" });
  writeFileSync(file, "invalid");
  assert.deepEqual(store.list(), []);
});

test("review API settings are session-only without a secure OS backend", () => {
  store.save(fixed);
  storage.available = false;
  const status = store.save({ ...fixed, key: "temporary" });
  assert.equal(status.sessionOnly, true);
  assert.deepEqual(store.list(), [status]);
  assert.equal(store.get("openai")?.key, "temporary");
  assert.deepEqual(readdirSync(dir), []);
  storage.available = true;
  assert.deepEqual(new ReviewApiStore(dir, storage).list(), []);
  store.remove("openai");
  assert.deepEqual(store.list(), []);
  if (process.platform === "linux") {
    storage.backend = "basic_text";
    assert.equal(store.save(custom).sessionOnly, true);
    assert.deepEqual(readdirSync(dir), []);
  }
});

test("review API storage validates IPC values and accepts provider-specific model IDs", () => {
  for (const invalid of ["../escape", "__proto__", "constructor"]) {
    const provider = invalid as ChatApi;
    assert.throws(() => store.save({ ...fixed, provider }), { message: "apiRequest" });
    assert.throws(() => store.remove(provider), { message: "apiRequest" });
  }
  for (const baseUrl of ["", "http://remote.test", "https://user:pass@example.test", "https://example.test?token=1"]) {
    assert.throws(() => store.save({ ...custom, baseUrl }), { message: "apiUrl" });
  }
  assert.throws(() => store.save({ ...fixed, baseUrl: custom.baseUrl }), { message: "apiUrl" });
  for (const key of ["", " ", "one\ntwo", "x".repeat(8193)]) {
    assert.throws(() => store.save({ ...fixed, key }), { message: "apiKey" });
  }
  for (const model of ["", "models/", "a/../b", "a b", "a?b", "a#b", "a\\b", "a\0b", "a//b"]) {
    assert.throws(() => store.save({ ...fixed, model }), { message: "apiModel" });
  }
  assert.throws(() => store.save({ ...fixed, provider: "google", model: "models/name/extra" }), { message: "apiModel" });
  store.save({ ...fixed, provider: "google", model: "models/example" });
  store.save({ ...fixed, provider: "openrouter", model: "vendor/name:free" });
  assert.deepEqual(store.list().map(s => s.model), ["models/example", "vendor/name:free"]);
});
