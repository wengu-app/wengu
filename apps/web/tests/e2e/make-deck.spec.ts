import { expect, test, type Page } from "@playwright/test";
import { openApp } from "./helpers.ts";

async function createDeck(page: Page, from: "welcome" | "make", name: string) {
  await page.getByTestId(from + "-create-deck").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill(name);
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page.getByTestId("make-deck")).toContainText(name);
}

test("create a first deck on Welcome, see it on Home before adding any cards", async ({page}) => {
  await openApp(page, {lang:"zh"});
  await expect(page.getByTestId("sync-token")).toBeVisible();
  await page.getByTestId("start-local").click();
  await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("start-local")).toHaveCount(0);
  await createDeck(page, "welcome", "开发笔记");
  await expect(page.locator(".stock-card").first()).toBeVisible();
  await page.getByTestId("page-back").click();
  await expect(page.getByTestId("deck-row")).toContainText("开发笔记");
});

test("create or switch decks without losing a draft, then save to the selected deck", async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await openApp(page, {lang:"zh"});
  await page.getByTestId("start-local").click();
  await page.locator('a[href="#/make"]').click();
  await expect(page.getByTestId("make-create-deck")).toBeVisible();
  await page.locator(".stock-card").first().click();
  const field = (i: number) => page.getByTestId("add-field-" + i).locator(".fe-rich");
  await field(0).fill("谁创建窗口？");
  await field(1).fill("主进程");
  await page.getByTestId("make-create-deck").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await createDeck(page, "make", "一号卡组");
  await createDeck(page, "make", "二号卡组");
  await page.getByTestId("make-deck").click();
  await page.getByRole("option", {name:"一号卡组"}).click();
  await expect(field(0)).toHaveText("谁创建窗口？");
  await expect(field(1)).toHaveText("主进程");
  await page.getByTestId("add-note-submit").click();
  await expect.poll(() => page.evaluate(async () => (await window.__wenguDb!.deckTree()).map(d => [d.name,d.totalItems]).sort())).toEqual([["一号卡组",1],["二号卡组",0]]);
  await page.reload();
  await expect(page.getByTestId("make-deck")).toContainText("一号卡组");
});
