import { test, expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const binary = process.env.WENGU_OFFICIAL_BINARY;
test.skip(!binary, "Set WENGU_OFFICIAL_BINARY to a server built with VITE_WENGU_OFFICIAL=1");

test("official accounts sync across devices and keep separate offline collections", async ({ browser, request }) => {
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
    await expect.poll(async () => (await request.get(origin + "/healthz").catch(() => null))?.status()).toBe(204);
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
    await expect(phone.getByTestId("sync")).toContainText("ada@example.invalid");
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
    await phone.getByTestId("sign-out").click();
    await expect(phone.locator("input[name=password]")).toBeVisible();
    await expect(laptop.getByTestId("deck-row")).toContainText("物理");
    await laptop.evaluate(async () => { await navigator.serviceWorker.ready; });
    await laptop.context().setOffline(true);
    await laptop.reload();
    await expect(laptop.getByTestId("deck-row")).toContainText("物理");
    await enter(phone, "Grace@example.invalid", true);
    await expect(phone.getByTestId("welcome-create-deck")).toBeVisible();
    await expect(phone.getByTestId("deck-row")).toHaveCount(0);
    await phone.getByTestId("sign-out").click();
    await expect(phone.locator("input[name=password]")).toBeVisible();
    await enter(phone, "Ada@example.invalid");
    await expect(phone.getByTestId("deck-row")).toContainText("物理");
  } finally {
    await phone.close();
    await laptop.close();
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
