import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { importFile, launch, useTestSettings, waitSide } from "./launch.ts";

test("native starter package reviews all ten cards in place and spaces shared targets", async () => {
  test.setTimeout(120_000);
  const app = await launch({
    args: process.platform === "linux" ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [],
  });
  const { page } = app;
  page.on("pageerror", (e) => console.error(e.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.text().includes("Artifact unavailable")) console.error(msg.text().slice(0, 300));
  });
  const shots = process.env.WENGU_STARTER_SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  try {
    await useTestSettings(page);
    await importFile(page, fileURLToPath(new URL("../../../examples/visual-cards/starter-10.wgpkg", import.meta.url)));
    await page.evaluate(() => (location.hash = "#/review"));
    const frame = page.frameLocator(".visual-card iframe");
    const main = frame.locator("main[data-card]");
    const order: string[] = [];
    for (let i = 0; i < 10; i++) {
      await waitSide(page, "question");
      await expect(main).toHaveAttribute("data-phase", "question");
      const file = await main.getAttribute("data-card");
      if (file === "lattice") await expect(main).toHaveAttribute("data-loaded", "true");
      const name = file + ((await main.getAttribute("data-target")) ?? "");
      order.push(name);
      if (file === "normal") await frame.getByRole("button", { name: "2σ" }).click();
      if (file === "harmonics") await expect(frame.locator(".katex")).toBeVisible();
      if (file === "search") {
        await page.waitForTimeout(450);
        await page.getByRole("button", { name: "Enable keyboard" }).click();
        await page.keyboard.press("Space");
        await expect(page.getByText(/Rated Again/)).toBeVisible();
        await page.locator(".toast-action", { hasText: "Undo" }).click();
        await expect(main).toHaveAttribute("data-card", "search");
      }
      const token = await main.evaluate((e) => (e.dataset.token = Math.random().toString()));
      if (shots) await page.screenshot({ path: path.join(shots, name + "-question.png") });
      await page.keyboard.press("Space");
      await waitSide(page, "answer");
      await expect(main).toHaveAttribute("data-phase", "reveal");
      await expect(main).toHaveAttribute("data-token", token);
      await expect(main.locator("footer .answer")).toBeVisible();
      if (shots) await page.screenshot({ path: path.join(shots, name + "-answer.png") });
      if (file === "roots") {
        await page.getByTestId("visual-toggle").click();
        await expect(page.getByTestId("card-frame")).not.toHaveClass(/is-hidden/);
        await expect(page.frameLocator('[data-testid="card-frame"]').locator("#qa")).toContainText("运输");
        await page.getByTestId("visual-toggle").click();
        await expect(page.getByTestId("visual-card")).toBeVisible();
        await expect(main).toHaveAttribute("data-phase", "reveal");
      }
      await page.keyboard.press("Digit4");
    }
    await expect(page.getByTestId("done")).toBeVisible();
    expect(Math.abs(order.indexOf("latticecorner") - order.indexOf("latticecenter"))).toBeGreaterThan(1);
    expect(order.sort()).toEqual([
      "axon",
      "force",
      "harmonics",
      "latticecenter",
      "latticecorner",
      "normal",
      "pendulum",
      "roots",
      "search",
      "solstice",
    ]);
  } finally {
    await app.close();
  }
});
