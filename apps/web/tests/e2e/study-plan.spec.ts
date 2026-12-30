import { expect, test } from "@playwright/test";
import { openApp } from "./helpers.ts";

test("study plan persists, adjusts today's allowance and can restore daily limits", async ({ page }) => {
  await openApp(page);
  await page.waitForFunction(() => !!window.__wenguDb);
  const id = await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Vocabulary");
    const noteTypeId = await db.createStockNoteType("basic");
    await db.addKnowledgePoints(Array.from({ length: 24 }, (_, i) => ({ deckId, noteTypeId, fields: [String(i), "answer"] })));
    return deckId;
  });
  await page.reload();
  await page.locator(".deck-section").waitFor();
  await page.goto("./#/deck/" + id);
  const open = page.getByTestId("deck-plan");
  const save = page.getByTestId("save-plan");
  const count = page.getByTestId("queue-sum").locator("strong");
  const done = page.getByTestId("queue-clear");
  await expect(count).toHaveText("20");
  await open.click();
  // Opens on the every-day limits; target retention is a 70–99 slider above both scopes.
  await expect(page.getByTestId("plan-tab-daily")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("plan-new").fill("5");
  await page.getByTestId("plan-review").fill("40");
  await page.getByTestId("plan-retention").fill("94");
  await page.getByTestId("plan-tab-today").click();
  await page.getByTestId("plan-only").check();
  await expect(page.getByTestId("plan-today-new")).toBeDisabled();
  await page.getByTestId("plan-tab-daily").click();
  await expect(page.getByTestId("plan-flag")).toContainText("Reviews only today");
  await save.click();
  await expect(done).toContainText("Daily plan complete");
  await page.reload();
  // A plan changed for today reopens on the today-only limits.
  await open.click();
  await expect(page.getByTestId("plan-tab-today")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("plan-only")).toBeChecked();
  await page.getByTestId("plan-only").uncheck();
  await page.getByTestId("plan-more-today-new").click();
  await page.getByTestId("plan-more-today-review").click();
  await save.click();
  await expect(count).toHaveText("15");
  await open.click();
  await expect(page.getByTestId("plan-today-review")).toHaveValue("90");
  await page.getByRole("button", { name: "Use daily limits" }).click();
  await save.click();
  await expect(count).toHaveText("5");
  const state = await page.evaluate(id => window.__wenguDb!.study(id), id);
  expect(state.card?.schedule.desiredRetention).toBe(.94);
});
