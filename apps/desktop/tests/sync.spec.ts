import { test, expect, chromium, webkit, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { launch, SCRATCH, useTestSettings } from "./launch.ts";

const binary = process.env.WENGU_SYNC_BINARY;
test.skip(!binary, "Build apps/server and set WENGU_SYNC_BINARY to exercise desktop, web and PWA");
test("desktop creation → Web edit → offline PWA cold start and review → desktop", async () => {
  const listener = createServer();
  await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
  const addr = listener.address();
  if (!addr || typeof addr === "string") throw new Error("No test port");
  await new Promise<void>(resolve => listener.close(() => resolve()));
  const dir = mkdtempSync(path.join(SCRATCH, "wengu-sync-"));
  const origin = "http://127.0.0.1:" + addr.port;
  const token = randomUUID();
  const start = () => spawn(binary!, [], { env: { ...process.env, WENGU_TOKEN: token, WENGU_DATA: dir, WENGU_HOST: "127.0.0.1", PORT: String(addr.port) } });
  let server = start();
  // WebKit private contexts cannot open the persistent OPFS database.
  const engine = process.env.WENGU_SYNC_WEBKIT ? webkit : chromium;
  const launchOptions = engine === chromium ? { channel: "chromium" } : {};
  const browser = await chromium.launchPersistentContext("", { channel: "chromium", locale: "en-US" });
  const mobile = await engine.launchPersistentContext("", {
    ...launchOptions, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "zh-CN",
  });
  const app = await launch();
  const open = async (page: Page) => {
    await page.addInitScript(() => { if (window.top === window) localStorage.setItem("wengu.debug", "1"); });
    await page.goto(origin);
    await page.getByTestId("welcome").waitFor();
  };
  const connect = async (p: Page) => {
    await p.evaluate(() => { location.hash = "#/settings"; });
    if (p === app.page) await p.getByTestId("sync-url").fill(origin);
    await p.getByTestId("sync-token").fill(token);
    await p.getByTestId("sync-connect").click();
    await expect(p.getByTestId("sync")).toContainText(/Synced at|上次同步/, {timeout: 10000});
  };
  try {
    const desktop = app.page;
    await useTestSettings(desktop);
    await desktop.getByTestId("welcome").waitFor();
    const note = await desktop.evaluate(async () => {
      const db = window.__wenguDb!;
      const deckId = await db.createDeck("计算机网络");
      const noteTypeId = await db.createStockNoteType("basic");
      await db.putMedia("sample.bin", new Uint8Array([1,2,3]));
      return db.addKnowledgePoint({deckId, noteTypeId, fields: ["DNS 的主要作用是什么？", "待编辑"]});
    });
    await connect(desktop);
    const web = await browser.newPage();
    await open(web);
    await connect(web);
    await desktop.waitForTimeout(1200);
    await web.evaluate(async id => {
      await window.__wenguDb!.updateKnowledgePoint({id, fields:["DNS 的主要作用是什么？","将域名解析为 IP 地址。"]});
    }, note.id);
    await web.getByTestId("sync-now").click();
    await expect(web.getByTestId("sync-now")).toBeEnabled();
    await expect.poll(() => desktop.evaluate(async id => (await window.__wenguDb!.getKnowledgePoint(id))?.fields[1], note.id),
      { timeout: 5000 }).toBe("将域名解析为 IP 地址。");

    const phone = await mobile.newPage();
    await open(phone);
    const welcome = phone.getByTestId("welcome");
    const primary = welcome.locator(".btn-primary");
    await expect(primary).toHaveText("连接并同步");
    await expect(primary).toBeInViewport();
    await expect(welcome.locator("input,button,a").first()).toHaveAttribute("data-testid", "sync-token");
    await welcome.getByTestId("sync-token").fill("incorrect");
    await primary.tap();
    await expect(welcome.getByRole("alert")).toContainText("访问密钥不正确");
    await welcome.getByTestId("sync-token").fill(token);
    await primary.tap();
    await expect(phone.getByTestId("deck-row")).toContainText("计算机网络", { timeout: 10000 });
    await phone.waitForFunction(() => !!navigator.serviceWorker.controller,undefined,{timeout:7000});
    expect(await phone.evaluate(async () => (await window.__wenguDb!.getMedia(["sample.bin"]))["sample.bin"]?.size)).toBe(3);
    await phone.waitForTimeout(1200);
    await web.evaluate(() => window.__wenguDb!.createDeck("SSE"));
    await web.getByTestId("sync-now").click();
    await expect(phone.getByTestId("deck-row").filter({ hasText: "SSE" })).toBeVisible({ timeout: 5000 });
    // Stop the actual origin. WebKit's synthetic offline mode also intercepts
    // service-worker navigations before the worker can answer.
    const stopped = new Promise<void>(resolve => server.once("exit", () => resolve()));
    server.kill();
    await stopped;
    if (engine === chromium) await mobile.setOffline(true);
    await phone.reload();
    await phone.getByTestId("deck-row").first().waitFor({timeout:10000});
    await phone.evaluate(() => { location.hash = "#/review"; });
    const card = phone.frameLocator('[data-testid="card-frame"]').locator("#qa");
    await expect(card).toContainText("DNS", { timeout: 10000 });
    await card.tap();
    await expect(card).toContainText("将域名解析");
    await card.tap();
    await expect(phone.getByTestId("rate-easy")).toBeVisible();
    expect(await card.evaluate(() => {
      try { return window.parent.document.title; } catch { return self.origin; }
    })).toBe("null");
    if (process.env.WENGU_SYNC_SHOTS) await phone.screenshot({path:path.join(process.env.WENGU_SYNC_SHOTS,"review-after.png"), animations: "disabled"});
    await phone.getByTestId("rate-easy").tap();
    await expect(phone.getByTestId("done")).toBeVisible();
    await phone.reload();
    await expect(phone.getByTestId("done")).toBeVisible();
    await phone.evaluate(() => { location.hash = "#/settings"; });
    server = start();
    await expect.poll(async () => fetch(origin + "/healthz").then(r => r.ok, () => false)).toBe(true);
    if (engine === chromium) await mobile.setOffline(false);
    else await phone.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(phone.getByTestId("sync")).toContainText("上次同步", {timeout: 10000});
    await expect.poll(() => desktop.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog), {timeout: 12000}).toBe(1);
    expect(await desktop.evaluate(async () => (await window.__wenguDb!.study()).card)).toBeNull();
    await expect.poll(() => web.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog), {timeout: 12000}).toBe(1);
    expect(await web.evaluate(async () => (await window.__wenguDb!.study()).card)).toBeNull();
  } finally {
    await app.close();
    await mobile.close();
    await browser.close();
    server.kill();
    rmSync(dir,{recursive:true,force:true});
  }
});
