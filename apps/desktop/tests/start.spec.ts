import { _electron as electron, expect, test } from "@playwright/test";
import { DESKTOP, launch, newProfile, useTestSettings } from "./launch.ts";

test("first launch offers accounts, self-hosting and a persistent local choice", async () => {
  const app = await launch();
  try {
    const { page } = app;
    await useTestSettings(page);
    await expect(page.getByTestId("start-login")).toBeVisible();
    await page.getByTestId("start-login").click();
    await expect(page.locator("input[name=email]")).toBeVisible();
    await page.locator(".start-back").click();
    await page.locator('a[href="#/server"]').click();
    await expect(page.getByTestId("sync-url")).toBeVisible();
    await expect(page.getByTestId("sync-token")).toBeVisible();
    await page.locator(".start-back").click();
    await page.getByTestId("start-local").click();
    await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
    await expect(page.getByTestId("start-login")).toHaveCount(0);
  } finally { await app.close(); }
});

test("official account session stays in the main process through sync and logout", async () => {
  test.skip(!!process.env.WENGU_APP_EXECUTABLE, "requires the main process inspector");
  const app = await electron.launch({
    args: [DESKTOP, ...(process.env.WENGU_TEST_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])],
    env: { ...process.env, WENGU_USER_DATA_DIR: newProfile() } as Record<string, string>,
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(() => {
      const space = "a".repeat(32);
      const cookie = "__Host-wengu=" + space + "." + "b".repeat(64);
      const base = "https://app.wengu.dev";
      globalThis.fetch = async (url, init) => {
        const headers = new Headers(init?.headers);
        if (headers.get("origin") !== base || init?.redirect !== "error") throw Error("Unexpected origin");
        const path = String(url).slice((base + "/api/v1/").length);
        if (!String(url).startsWith(base + "/api/v1/")) throw Error("Unexpected destination");
        if (path === "auth/login") return Response.json({ space, email: "ada@example.invalid" },
          { headers: { "Set-Cookie": cookie + "; Secure; HttpOnly; Path=/" } });
        if (headers.get("cookie") !== cookie || headers.get("x-wengu-space") !== space)
          return new Response(null, { status: 401 });
        if (path === "head") return Response.json({ space, rev: 0, tip: "", mediaBytes: 1048576 });
        if (path === "auth/logout") return new Response(null, { status: 204 });
        return new Response(null, { status: 404 });
      };
    });
    await useTestSettings(page);
    await page.getByTestId("start-login").click();
    await page.locator("input[name=email]").fill("ada@example.invalid");
    await page.locator("input[name=password]").fill("local-test-password");
    await page.locator("form button").click();
    await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("__Host-wengu");
    await page.locator('a[href="#/settings"]').click();
    await expect(page.getByTestId("sync")).toContainText("1.0 of 100 MB");
    await page.getByTestId("sign-out").click();
    await expect(page.locator("input[name=email]")).toBeVisible();
  } finally { await app.close(); }
});
