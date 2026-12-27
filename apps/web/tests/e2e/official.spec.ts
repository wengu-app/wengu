import { test as base, expect, type Page } from "@playwright/test";
import { importFixture } from "./helpers.ts";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const binary = process.env.WENGU_OFFICIAL_BINARY;
base.skip(!binary, "Set WENGU_OFFICIAL_BINARY to a server built with VITE_WENGU_OFFICIAL=1");

const test = base.extend<{ origin: string }>({
  origin: async ({ request }, use) => {
    const listener = createServer();
    await new Promise<void>(resolve => listener.listen(0, "127.0.0.1", resolve));
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("No test port");
    const port = String(address.port);
    await new Promise<void>(resolve => listener.close(() => resolve()));
    const dir = mkdtempSync(join(tmpdir(), "wengu-accounts-"));
    const origin = "http://localhost:" + port;
    const server = spawn(binary!, [], { env: {
      ...process.env, PORT: port, WENGU_DATA: dir, WENGU_HOST: "127.0.0.1",
      WENGU_ACCOUNTS_ORIGIN: origin, WENGU_RELAY_SECRET: "",
    } });
    try {
      await expect.poll(async () => (await request.get(origin + "/healthz").catch(() => null))?.status()).toBe(204);
      await use(origin);
    } finally {
      server.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

test("official accounts sync across devices and keep separate offline collections", async ({ browser, origin }) => {
  const password = randomUUID();
  const phone = await browser.newPage({ locale: "zh-CN", viewport: { width: 390, height: 844 } });
  const laptop = await browser.newPage({ locale: "en-US" });
  async function enter(page: Page, email: string, register = false) {
    await page.goto(origin + (register ? "/#/register" : "/#/login"));
    await expect(page.locator("form input")).toHaveCount(2);
    await expect(page.locator("input[name=email]")).toHaveAttribute("type", "email");
    await expect(page.locator(".account-note")).toContainText("100 MB");
    await page.locator("input[name=email]").fill(email);
    await page.locator("input[name=password]").fill(password);
    const sent = page.waitForRequest(r => r.url().endsWith("/auth/" + (register ? "register" : "login")));
    await page.locator("form button").click();
    expect(Object.keys((await sent).postDataJSON()).sort()).toEqual(["email", "password"]);
  }
  try {
    for (const [page, lang, path] of [[phone, "zh", "register"], [laptop, "en", "login"]] as const) {
      await page.goto(origin + "/#/" + path);
      const email = page.locator("input[name=email]");
      const secret = page.locator("input[name=password]");
      const submit = page.locator("form button");
      const alert = page.getByRole("alert");
      await submit.click();
      await expect(email).toBeFocused();
      await email.fill("ada@example");
      await submit.click();
      await expect(alert).toContainText("name@example.com");
      await email.fill("ada@example.invalid");
      await expect(alert).toHaveCount(0);
      await submit.click();
      await expect(secret).toBeFocused();
      await secret.fill("短".repeat(9));
      await submit.click();
      await expect(alert).toHaveText(lang === "zh" ? "密码至少需要 10 个字符。" : "Use at least 10 characters.");
      await expect(secret).toHaveAttribute("aria-invalid", "true");
      await expect(email).toHaveAttribute("aria-invalid", "false");
      await secret.fill("长".repeat(100));
      await submit.click();
      await expect(alert).toHaveText(lang === "zh" ? "密码太长了，请缩短后再试。" : "Your password is too long. Try a shorter one.");
    }
    await enter(phone, "Ada@example.invalid", true);
    await expect(phone.getByTestId("sync-token")).toHaveCount(0);
    await expect(phone.getByTestId("welcome-create-deck")).toBeVisible();
    // A review key belongs to one local profile, even when other collection data syncs.
    await phone.locator('a[href="#/settings"]').click();
    await phone.getByTestId("chat-api-manage").click();
    await expect(phone.getByTestId("api-key")).toHaveAccessibleDescription(/浏览器本地.*不会上传到温故云端.*所选服务商/);
    await phone.getByTestId("api-key").fill(randomUUID());
    await phone.getByTestId("api-model").fill("phone-model");
    await phone.getByTestId("api-save").click();
    await expect(phone.getByTestId("chat-default")).toContainText("phone-model");
    await phone.getByTestId("page-back").click();
    const stream = laptop.waitForResponse(r => r.url().endsWith("/api/v1/events") && r.status() === 200);
    await enter(laptop, "ada@example.invalid");
    expect((await stream).headers()["content-type"]).toBe("text/event-stream");
    await expect(laptop.getByTestId("welcome-create-deck")).toBeVisible();
    // Let the initial sync settle. No focus, route changes or manual sync on the receiving device.
    await laptop.waitForTimeout(1200);
    await phone.getByTestId("welcome-create-deck").click();
    const dialog = phone.getByRole("dialog");
    await dialog.getByRole("textbox").fill("物理");
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    await phone.getByTestId("page-back").click();
    await expect(laptop.getByTestId("deck-row")).toContainText("物理", { timeout: 5000 });
    await phone.locator('a[href="#/settings"]').click();
    await expect(phone.getByTestId("sync")).toContainText("ada@example.invalid");
    await phone.getByTestId("sign-out").click();
    await expect(phone.locator("input[name=password]")).toBeVisible();
    await expect(laptop.getByTestId("deck-row")).toContainText("物理");
    await laptop.evaluate(async () => { await navigator.serviceWorker.ready; });
    await laptop.context().setOffline(true);
    await laptop.reload();
    await expect(laptop.getByTestId("deck-row")).toContainText("物理");
    await laptop.locator('a[href="#/settings"]').click();
    await expect(laptop.getByTestId("chat-api-manage")).toBeEnabled();
    await expect(laptop.getByTestId("chat-default")).toHaveCount(0);
    await enter(phone, "Grace@example.invalid", true);
    await expect(phone.getByTestId("welcome-create-deck")).toBeVisible();
    await expect(phone.getByTestId("deck-row")).toHaveCount(0);
    await phone.locator('a[href="#/settings"]').click();
    await expect(phone.getByTestId("chat-api-manage")).toBeEnabled();
    await expect(phone.getByTestId("chat-default")).toHaveCount(0);
    await phone.getByTestId("sign-out").click();
    await expect(phone.locator("input[name=password]")).toBeVisible();
    await enter(phone, "Ada@example.invalid");
    await expect(phone.getByTestId("deck-row")).toContainText("物理");
    await phone.locator('a[href="#/settings"]').click();
    await expect(phone.getByTestId("chat-default")).toContainText("phone-model");
  } finally {
    await phone.close();
    await laptop.close();
  }
});

test("local cards stay private until confirmed and survive copying to a new account", async ({ browser, origin }) => {
  const page = await browser.newPage({ locale: "zh-CN" });
  const remote = await browser.newPage({ locale: "zh-CN" });
  const password = randomUUID();
  async function submit(p: Page) {
    await p.locator("input[name=email]").fill("local@example.invalid");
    await p.locator("input[name=password]").fill(password);
    await p.locator("form button").click();
  }
  try {
    await page.goto(origin);
    await page.getByTestId("start-login").click();
    await page.locator(".start-back").click();
    await page.getByTestId("start-local").click();
    await page.getByTestId("welcome-create-deck").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("本机英语");
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    await page.locator(".stock-card").first().click();
    await page.getByTestId("add-field-0").locator(".fe-rich").fill("Monday");
    await page.getByTestId("add-field-1").locator(".fe-rich").fill("星期一");
    await page.getByTestId("add-note-submit").click();
    await expect(page.getByTestId("add-field-0").locator(".fe-rich")).toHaveText("");
    await page.getByTestId("page-back").click();
    const draft = page.getByTestId("add-field-0").locator(".fe-rich");
    await page.locator(".top-make").click();
    await draft.fill("本机草稿");
    await page.locator('a[href="#/settings"]').click();
    await page.getByTestId("sync").locator('a[href="#/login"]').click();
    await page.locator(".account-switch button").click();
    await submit(page);
    await expect(page.getByTestId("copy-local")).toBeVisible();
    await remote.goto(origin + "/#/login");
    await submit(remote);
    await expect(remote.getByTestId("welcome-create-deck")).toBeVisible();
    page.once("dialog", d => d.dismiss());
    await page.getByTestId("copy-local").click();
    await expect(page.getByTestId("copy-local")).toBeVisible();
    page.once("dialog", d => d.accept());
    await page.getByTestId("copy-local").click();
    await expect(page.getByTestId("deck-row")).toContainText("本机英语");
    await expect(remote.getByTestId("deck-row")).toContainText("本机英语", { timeout: 10000 });
    await page.locator('a[href="#/settings"]').click();
    await page.locator(".top-make").click();
    await expect(draft).toBeEmpty();
    await draft.fill("账号草稿");
    await page.locator('a[href="#/settings"]').click();
    await page.getByTestId("sign-out").click();
    await page.locator(".start-back").click();
    await expect(page.getByTestId("deck-row")).toContainText("本机英语");
    await page.locator(".top-make").click();
    await expect(draft).toHaveText("本机草稿");
  } finally {
    await page.close();
    await remote.close();
  }
});

test("a failed first download stays on recovery until the account is checked", async ({ browser, origin }) => {
  const page = await browser.newPage({ locale: "zh-CN", serviceWorkers: "block" });
  try {
    await page.route("**/api/v1/head", route => route.abort());
    await page.goto(origin + "/#/register");
    await page.locator("input[name=email]").fill("retry@example.invalid");
    await page.locator("input[name=password]").fill(randomUUID());
    await page.locator("form button").click();
    const retry = page.getByRole("button", { name: "重试" });
    await expect(retry).toBeVisible();
    await expect(page.getByTestId("welcome-create-deck")).toHaveCount(0);
    await page.reload();
    await expect(retry).toBeVisible();
    await page.unroute("**/api/v1/head");
    await retry.click();
    await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
    await expect(page.getByTestId("start-login")).toHaveCount(0);
  } finally { await page.close(); }
});

test("over-quota imports stay local and show the limit before uploading a file", async ({browser, origin}) => {
  const page = await browser.newPage({ locale: "zh-CN", serviceWorkers: "block" });
  try {
    const writes: string[] = [];
    await page.route("**/api/v1/head", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), mediaBytes: 100_000_000 } });
    });
    page.on("request", request => {
      if (request.method() === "PUT" || request.url().endsWith("/commits")) writes.push(request.url());
    });
    await page.goto(origin + "/#/register");
    await page.locator("input[name=email]").fill("quota@example.invalid");
    await page.locator("input[name=password]").fill(randomUUID());
    await page.locator("form button").click();
    await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
    await importFixture(page, "full-latest.apkg", false);
    await expect(page.getByTestId("import-summary").getByRole("alert")).toContainText("附件总量超过 100 MB，暂不支持同步");
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByTestId("deck-row").first()).toBeVisible();
    await page.locator('a[href="#/settings"]').click();
    await expect(page.getByTestId("sync")).toContainText("100.0 / 100 MB");
    await expect(page.getByTestId("sync")).toContainText("卡组已保存在本机");
    expect(writes).toEqual([]);
  } finally { await page.close(); }
});

test("account and self-hosted back controls restore settings", async ({ browser, origin }) => {
  const page = await browser.newPage({ locale: "zh-CN" });
  try {
    await page.goto(origin);
    await page.getByTestId("start-local").click();
    await page.locator('a[href="#/settings"]').click();
    const sync = page.getByTestId("sync");
    await sync.locator('[href="#/login"]').click();
    await page.locator(".account-switch button").click();
    await page.getByTestId("page-back").click();
    await expect(sync).toBeVisible();
    await sync.locator('[href="#/server"]').click();
    await page.getByTestId("page-back").click();
    await expect(sync).toBeVisible();
  } finally {
    await page.close();
  }
});
