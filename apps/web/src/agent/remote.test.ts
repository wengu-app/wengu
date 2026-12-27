// Exercise the HTTP boundary against a real sync batch, independently of the desktop bridge.
import { chromium } from "@playwright/test";
import { openNodeEngine } from "@wengu/core/node";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const binary = process.env.WENGU_MCP_BINARY;
const screenshots = process.env.WENGU_MCP_SCREENSHOTS;
it.skipIf(!binary).each(["self", "accounts"])("MCP consent, synced study data and revocation (%s)", async mode => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("No port");
  const port = String(address.port);
  await new Promise<void>(resolve => listener.close(() => resolve()));
  const origin = "http://localhost:" + port;
  const root = mkdtempSync(join(tmpdir(), "wengu-mcp-"));
  const owner = randomBytes(32).toString("hex");
  const hosted = mode === "accounts";
  const child = spawn(binary!, [], { env: {
    WENGU_MCP_ORIGIN: origin, PORT: port, WENGU_HOST: "127.0.0.1", WENGU_TOKEN: owner,
    WENGU_ACCOUNTS_ORIGIN: hosted ? origin : "", WENGU_DATA: root,
  } });
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 900, height: 740 } });
    const request = page.request;
    await expect.poll(async () => (await request.get(origin + "/healthz").catch(() => null))?.status()).toBe(204);
    let headers: Record<string, string> = { Authorization: "Bearer " + owner };
    if (hosted) {
      const registered = await request.post(origin + "/api/v1/auth/register", {
        headers: { Origin: origin }, data: { email: "learner@example.org", password: owner },
      });
      expect(registered.status()).toBe(200);
      headers = { "X-Wengu-Space": (await registered.json()).space, Origin: origin };
    }
    const db = await openNodeEngine();
    const deckId = db.createDeck("AI");
    const noteTypeId = db.createStockNoteType("basic");
    const n = db.addKnowledgePoint({ deckId, noteTypeId, fields: ["RAG 是什么？", "<b>检索增强生成</b>"] });
    db.study();
    db.syncStart(await (await request.get(origin + "/api/v1/head", { headers })).json());
    const sync = async () => {
      const batch = db.syncPrepare()!;
      const saved = await request.post(origin + "/api/v1/commits", { headers, data: batch });
      expect(saved.status()).toBe(201);
      await db.syncApply(batch);
    };
    await sync();
    // Intercept the entire callback locally, including the temporary authorization code.
    const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";

    const verifier = randomBytes(32).toString("hex");
    const client = { client_id: "https://chatgpt.com/oauth/client.json", redirect_uri: redirect, resource: origin + "/mcp" };
    const auth = new URLSearchParams({ ...client, response_type: "code", code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), scope: "notes.read reviews.read", state: "fixture" });
    await page.goto(origin + "/oauth/authorize?" + auth);
    if (await page.getByText("继续", { exact: true }).isVisible()) await page.getByText("继续", { exact: true }).click();
    if (screenshots) {
      await page.screenshot({ path: join(screenshots, mode + "-authorize.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: join(screenshots, mode + "-mobile.png"), fullPage: true });
      await page.setViewportSize({ width: 900, height: 740 });
    }
    if (!hosted) await page.locator("[name=owner_key]").fill(owner);
    let callback = "";
    await page.route(origin + "/oauth/authorize**", async route => {
      const response = await route.fetch({ maxRedirects: 0 });
      callback = response.headers()["location"] ?? "";
      if (response.status() !== 303) return route.fulfill({ response });
      await route.fulfill({ status: 200, body: "Test callback" });
    });
    await page.getByText("允许访问", { exact: true }).click({ timeout: 4000 });
    expect(callback.startsWith(redirect + "?"), (await page.locator("body").innerText()).slice(0, 80)).toBe(true);
    const code = new URL(callback).searchParams.get("code")!;
    const exchange = await request.post(origin + "/oauth/token", { form: { ...client, grant_type: "authorization_code", code_verifier: verifier, code } });
    expect(exchange.status()).toBe(200);
    const { access_token, refresh_token } = await exchange.json();
    const rpc = (method: string, params: object) => request.post(origin + "/mcp", {
      headers: { Authorization: "Bearer " + access_token, Accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method, params },
    });
    const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect((await init.json()).result.serverInfo.name).toBe("wengu");
    const tools = (await (await rpc("tools/list", {})).json()).result.tools;
    expect(tools).toHaveLength(5);
    const call = async (name: string, args: object) => {
      const response = await rpc("tools/call", { name, arguments: args });
      const body = await response.json();
      expect(body.result?.structuredContent, JSON.stringify(body)).toBeDefined();
      return body.result.structuredContent;
    };
    expect((await call("search_notes", { text: "RAG" })).notes[0].id).toBe(n.id);
    expect((await call("get_note", { id: n.id })).fields.Back).toBe("检索增强生成");
    db.answer({ itemId: n.itemIds[0]!, rating: 3, takenMs: 3200 });
    await sync();
    const period = { timeZone: "Asia/Singapore" };
    const attempt = (await call("list_reviews", period)).reviews[0];
    expect(attempt.rating).toBe("good");
    expect(attempt).not.toHaveProperty("excerpt");
    const recent = await call("list_reviews", { ...period, includeNotes: true });
    expect(recent.reviews[0]).toMatchObject({ noteId: n.id, excerpt: "RAG 是什么？" });
    expect((await call("get_study_summary", period)).totals.takenMs).toBe(3200);
    const ctx = await call("get_learning_context", { ...period, topics: [{ name: "RAG" }] });
    expect(ctx.topics[0].matches[0].reviewDays[0].first).toBe("good");
    expect(ctx.sourceRevision).toBe(2);
    await page.goto(origin + "/oauth/connections");
    if (await page.getByText("继续", { exact: true }).isVisible()) await page.getByText("继续", { exact: true }).click();
    if (!hosted) {
      await page.locator("[name=owner_key]").fill(owner);
      await page.getByText("查看连接").click();
    }
    await page.getByText("撤销", { exact: true }).waitFor({timeout: 4000});
    if (screenshots) await page.screenshot({ path: join(screenshots, mode + "-connections.png"), fullPage: true });
    await page.getByText("撤销", { exact: true }).click();
    await page.getByRole("status").waitFor({timeout: 4000});
    expect((await rpc("tools/list", {})).status()).toBe(401);
    expect((await request.post(origin + "/oauth/token", { form: {
      client_id: client.client_id, grant_type: "refresh_token", refresh_token,
    } })).status()).toBe(400);
  } finally {
    await browser?.close();
    child.kill();
    if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
