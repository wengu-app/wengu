import { expect, test } from "@playwright/test";
import { openApp } from "./helpers.ts";

test("full backup gives recovery instructions when an interactive asset is missing", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Chemistry");
    const noteTypeId = await db.createStockNoteType("basic");
    const { id } = await db.addKnowledgePoint({ noteTypeId, deckId, fields: ["Q", "A"], tags: [] });
    const { workId } = await db.saveVisualWork({ title: "Example", html: "<p>Q</p>" });
    await db.bindVisualCards(workId, [{ kpId: id, posterFront: { hash: "a".repeat(64), size: 1073742, mime: "image/png" } }]);
  });
  await page.goto("./#/settings");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByTestId("export-go").click();
  const alert = page.getByTestId("export-dialog").getByRole("alert");
  await expect(alert).toBeVisible();
  if (process.env.WENGU_SHOTS) await page.screenshot({ path: process.env.WENGU_SHOTS + "/export.png" });
  await expect(alert.getByText(/Sync and wait for downloads.*original device/)).toBeVisible();
});
