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

async function library(page: Page) {
  await openApp(page, { lang: "zh" });
  await page.getByTestId("start-local").click();
  const ids = await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const noteTypeId = await db.createStockNoteType("basic");
    const a = await db.createDeck("地理");
    const b = await db.createDeck("网络");
    for (const [deckId, front] of [[a, "国家"], [b, "TCP"], [b, "UDP"]] as const)
      await db.addKnowledgePoint({ noteTypeId, deckId, fields: [front, "Answer"] });
    return { a, b };
  });
  await page.reload();
  await expect(page.getByTestId("deck-row")).toHaveCount(2);
  return ids;
}

test("deck targeting, draft restoration and scoped completion", async ({ page }) => {
  const { a, b } = await library(page);
  const back = page.getByTestId("page-back");
  await page.locator(`a[href="#/deck/${a}"]`).click();
  await page.keyboard.press("a");
  await expect(page.getByTestId("make-deck")).toContainText("地理");
  const editor = page.getByTestId("add-field-0").locator(".fe-rich");
  await editor.fill("保留这张草稿");
  await back.click();
  await page.locator(`a[href="#/make?deck=${a}"]`).click();
  await expect(editor).toHaveText("保留这张草稿");
  await back.click();
  await page.getByTestId("deck-study").click();
  await page.getByTestId("reveal").click();
  await page.getByTestId("rate-easy").click();
  await expect(page.getByTestId("done")).toContainText("本组已完成");
  await expect(page.getByTestId("done")).toContainText("继续学习其他卡组 · 2 张");
  await expect(page.getByTestId("done").getByRole("button")).toBeFocused();
  await page.locator(".review-exit").click();
  await expect(page.getByTestId("deck-page")).toBeVisible();
  await back.click();
  await page.locator(`a[href="#/deck/${b}"]`).click();
  await page.locator(`a[href="#/make?deck=${b}"]`).click();
  await expect(page.getByTestId("make-deck")).toContainText("网络");
  await expect(editor).toBeEmpty();
});

test("mobile back returns to the filtered list, preserving edits and search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await library(page);
  await page.locator('.primary-nav a[href="#/browse"]').click();
  const search = page.getByTestId("browse-search");
  await search.fill("TCP");
  await expect(page.getByTestId("browse-row")).toHaveCount(1);
  await page.getByTestId("browse-row").click();
  const editor = page.getByTestId("field-1").locator(".fe-rich");
  await editor.fill("未保存的修改");
  await page.getByTestId("page-back").click();
  await expect(search).toHaveValue("TCP");
  await page.getByTestId("browse-row").click();
  await expect(editor).toHaveText("未保存的修改");
  await page.goBack();
  await expect(search).toHaveValue("TCP");
  await page.getByTestId("add-note").click();
  await page.getByTestId("page-back").click();
  await expect(search).toHaveValue("TCP");
  await expect(page.getByTestId("browse-row")).toHaveCount(1);
});

test("desktop editor retains each unsaved note, filters clear stale detail, toolbar uses arrows", async ({ page }) => {
  await library(page);
  await page.goto("./#/browse");
  const rows = page.getByTestId("browse-row");
  await rows.filter({ hasText: "TCP" }).click();
  const field = page.getByTestId("field-0");
  await field.locator(".fe-rich").fill("draft");
  await rows.filter({ hasText: "UDP" }).click();
  await expect(field.locator(".fe-rich")).toHaveText("UDP");
  await rows.filter({ hasText: "TCP" }).click();
  await expect(field.locator(".fe-rich")).toHaveText("draft");
  await field.locator(".fe-audio-tool").focus();
  await page.keyboard.press("End");
  await expect(field.getByTitle("HTML")).toBeFocused();
  await page.getByTestId("browse-search").fill("unmatched-query");
  await expect(page.getByTestId("browse-count")).toHaveAttribute("data-total", "0");
  await expect(page.getByTestId("note-editor")).toHaveCount(0);
});

test("back restores the deck list position, including for a deep row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await library(page);
  await page.evaluate(async () => {
    for (let i = 0; i < 18; i++) await window.__wenguDb!.createDeck("Topic " + i);
  });
  await page.reload();
  const last = page.locator(".deck-link").last();
  await last.scrollIntoViewIfNeeded();
  const main = page.locator("main");
  const offset = await main.evaluate(el => el.scrollTop);
  expect(offset).toBeGreaterThan(300);
  await last.click();
  await expect(page.getByTestId("deck-page")).toBeVisible();
  await expect(page.getByTestId("page-back")).toBeInViewport();
  await page.getByTestId("page-back").click();
  await expect(last).toBeInViewport();
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBe(offset);
});

test("progress and review trends lead the library, with fixed navigation only outside review", async ({ page }) => {
  await library(page);
  const nav = page.locator(".primary-nav");
  const overview = page.getByTestId("study-overview");
  const action = page.getByRole("button", { name: "开始学习" });
  await expect(overview).toContainText("首次复习后");
  await expect(overview.locator("dd")).toHaveText(["0", "0", "0 秒", "—"]);
  const bar = await nav.boundingBox();
  const body = await overview.boundingBox();
  expect(bar!.y + bar!.height).toBeLessThan(body!.y);
  expect(bar!.x + bar!.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
  const links = await nav.getByRole("link").all();
  expect(links).toHaveLength(3);
  for (const link of links) expect((await link.boundingBox())!.y).toBe(bar!.y);
  expect(body!.y + body!.height).toBeLessThan((await action.boundingBox())!.y);
  await action.click();
  await expect(page.getByTestId("reveal")).toBeVisible();
  await expect(nav).toHaveCount(0);
  await page.getByTestId("reveal").click();
  await page.getByTestId("rate-easy").click();
  await expect(page.locator(".review-left")).toHaveText("剩余 2 张");
  await page.locator(".review-exit").click();
  await expect(overview.locator("dd").nth(0)).toHaveText("1");
  await expect(overview.locator("dd").nth(1)).toHaveText("1");
  await expect(overview.locator(".trend-day")).toHaveCount(7);
  const day = overview.getByRole("slider");
  await day.press("Home");
  await expect(day).toHaveAttribute("aria-valuetext", /0 次复习/);
  await day.press("End");
  await expect(day).toHaveAttribute("aria-valuetext", /1 次复习/);
  await overview.getByRole("button", { name: "30 天" }).click();
  await expect(overview.locator(".trend-day")).toHaveCount(30);
  await overview.getByRole("button", { name: "28 周" }).click();
  await expect(overview.locator(".heatmap i")).toHaveCount(196);
  await expect(overview.locator(".heatmap .is-today")).toHaveAttribute("title", /1 次复习/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav).toBeInViewport();
  expect((await nav.boundingBox())!.y).toBeGreaterThan(760);
  await nav.locator('[href="#/stats"]').click();
  await expect(page.getByTestId("stats")).toBeVisible();
  await nav.locator('[href="#/browse"]').click();
  await page.getByTestId("browse-row").first().click();
  await expect(page.getByTestId("note-editor")).toBeVisible();
  await expect(nav).toBeInViewport();
  await nav.locator('[href="#/"]').click();
  await action.click();
  await expect(page.getByTestId("reveal")).toBeVisible();
  await expect(nav).toHaveCount(0);
});
