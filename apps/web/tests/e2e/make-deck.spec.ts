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

test("home shows only today’s queues and decks, with history and forecast in statistics", async ({ page }) => {
  await library(page);
  const nav = page.locator(".primary-nav");
  const overview = page.getByTestId("study-overview");
  const action = page.getByRole("button", { name: "开始学习" });
  const totals = overview.locator(".queue-totals strong");
  const labels = ["新卡", "学习中", "复习中"];
  await expect(overview.locator("dt")).toHaveText(labels);
  await expect(page.locator(".deck-header .num")).toHaveText(labels);
  await expect(totals).toHaveText(["3", "0", "0"]);
  await expect(page.getByTestId("queue-sum")).toHaveText("3张待学习");
  // The bar only draws queues that have cards.
  await expect(overview.locator(".queue-bar i")).toHaveCount(1);
  await expect(page.locator(".stats-bento, .deck-stack")).toHaveCount(0);
  const spacing = () => overview.evaluate(root => ({
    label: getComputedStyle(root.querySelector(".queue-totals > div")!).gap,
    section: getComputedStyle(root.parentElement!).rowGap,
  }));
  await expect(spacing()).resolves.toEqual({ label: "8px", section: "32px" });
  const title = await overview.getByRole("heading").boundingBox();
  const sum = await page.getByTestId("queue-sum").boundingBox();
  const split = await overview.locator(".queue-bar").boundingBox();
  const start = await action.boundingBox();
  const panel = await overview.boundingBox();
  // Wide screens: the total starts at the title's edge, the button sits at the right edge on the total's row
  // and the bar spans both.
  expect(sum!.x).toBeCloseTo(title!.x, 0);
  expect(start!.x).toBeGreaterThan(sum!.x + sum!.width);
  expect(panel!.x + panel!.width - start!.x - start!.width).toBeCloseTo(title!.x - panel!.x, 0);
  expect(sum!.y + sum!.height).toBeCloseTo(start!.y + start!.height, 0);
  expect(split!.x).toBeCloseTo(sum!.x, 0);
  expect(split!.x + split!.width).toBeCloseTo(start!.x + start!.width, 0);
  const bar = await nav.boundingBox();
  const body = await overview.boundingBox();
  expect(bar!.y + bar!.height).toBeLessThan(body!.y);
  expect(bar!.x + bar!.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
  const links = await nav.getByRole("link").all();
  expect(links).toHaveLength(3);
  for (const link of links) expect((await link.boundingBox())!.y).toBe(bar!.y);
  await expect(page.getByTestId("deck-row").first()).toBeInViewport();
  await nav.locator('[href="#/stats"]').click();
  const todayCard = page.getByRole("region", { name: "今日表现" });
  const forecast = page.getByRole("region", { name: "复习预测" });
  const retention = page.getByRole("region", { name: "记忆保持率" });
  const history = page.getByRole("region", { name: "复习历史" });
  await expect(forecast).toContainText("未来 7 天暂无卡片到期");
  await expect(history).toContainText("首次复习后");
  expect((await todayCard.boundingBox())!.y).toBe((await retention.boundingBox())!.y);
  expect((await retention.boundingBox())!.y).toBeLessThan((await forecast.boundingBox())!.y);
  expect((await forecast.boundingBox())!.y).toBeLessThan((await history.boundingBox())!.y);
  await nav.locator('[href="#/"]').click();
  await action.click();
  await expect(page.getByTestId("reveal")).toBeVisible();
  await expect(nav).toHaveCount(0);
  await page.getByTestId("reveal").click();
  await page.getByTestId("rate-easy").click();
  await expect(page.locator(".review-left")).toHaveText("剩余 2 张");
  await page.locator(".review-exit").click();
  // The finished card closes the legend as a last item while others are still left.
  await expect(totals).toHaveText(["2", "0", "0", "1"]);
  await expect(overview.getByTestId("queue-done")).toHaveText("已完成1");
  await expect(overview.locator('.queue-bar [data-queue="done"]')).toHaveCount(1);
  await expect(overview).not.toContainText(/已复习|用时|预计/);
  await expect(page.locator(".stats-bento")).toHaveCount(0);
  // Like Anki’s deck overview: anywhere on a row opens the deck page, and Space starts that deck.
  await expect(page.getByTestId("deck-row").getByRole("button", { name: "学习" })).toHaveCount(0);
  const cell = (await page.locator('[data-testid="deck-row"]:not(.deck-idle) .num').first().boundingBox())!;
  await page.mouse.click(cell.x + cell.width / 2, cell.y + cell.height / 2);
  await expect(page.getByTestId("deck-page")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".review-left")).toHaveText("剩余 2 张");
  await page.locator(".review-exit").click();
  await nav.locator('[href="#/"]').click();
  await expect(totals).toHaveText(["2", "0", "0", "1"]);
  await nav.locator('[href="#/stats"]').click();
  await expect(page.getByTestId("stats-today-reviews")).toHaveText("1");
  await expect(history).not.toContainText("今天 · 1 次复习");
  await expect(history).toContainText("近 3 个月");
  // 91 days in calendar weeks: rows are Monday to Sunday, padding fills the first and last week.
  await expect(history.locator(".heatmap i:not(.is-pad)")).toHaveCount(91);
  const firstRow = await history.locator(".heatmap i").evaluateAll((cells) => cells.findIndex((c) => !c.classList.contains("is-pad")));
  const firstDay = await page.evaluate(async () => (await window.__wenguDb!.stats({ historyDays: 91 })).history[0]!.dayStartMs);
  expect(firstRow).toBe((new Date(firstDay).getDay() + 6) % 7);
  await expect(history.locator(".heatmap-weekdays span").first()).toHaveText("一");
  await expect(history.locator(".is-today")).toHaveAttribute("data-level", "4");
  const day = history.getByRole("slider");
  await day.press("Home");
  await expect(day).toHaveAttribute("aria-valuetext", /0 次复习/);
  await day.press("ArrowRight");
  await expect(day).toHaveAttribute("aria-valuenow", String(firstRow + 7));
  await expect(history).not.toContainText("新学 1 张");
  await day.press("End");
  await expect(day).toHaveAttribute("aria-valuetext", /今天 · 1 次复习/);
  await expect(history).toContainText("新学 1 张");
  await day.press("Space");
  await expect(page.getByTestId("stats")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect((await todayCard.boundingBox())!.y).toBeLessThan((await retention.boundingBox())!.y);
  expect((await retention.boundingBox())!.y).toBeLessThan((await forecast.boundingBox())!.y);
  expect((await forecast.boundingBox())!.y).toBeLessThan((await history.boundingBox())!.y);
  await nav.locator('[href="#/"]').click();
  await expect(totals.first()).toBeInViewport();
  await expect(action).toBeInViewport();
  await expect(page.getByTestId("deck-row").first()).toBeInViewport();
  await expect(spacing()).resolves.toEqual({ label: "8px", section: "24px" });
  await expect(nav).toBeInViewport();
  expect((await nav.boundingBox())!.y).toBeGreaterThan(760);
  await nav.locator('[href="#/browse"]').click();
  await page.getByTestId("browse-row").first().click();
  await expect(page.getByTestId("note-editor")).toBeVisible();
  await expect(nav).toBeInViewport();
  await nav.locator('[href="#/"]').click();
  await action.click();
  await expect(page.getByTestId("reveal")).toBeVisible();
  await expect(nav).toHaveCount(0);
});

test("expanding nested decks at 320px keeps totals stable and count columns aligned", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await library(page);
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("网络::计算机网络基础与应用::传输层协议");
    const noteTypeId = (await db.listNoteTypes())[0]!.id;
    await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["TCP", "Answer"] });
  });
  await page.reload();
  const totals = page.locator(".queue-totals strong");
  await expect(totals).toHaveText(["4", "0", "0"]);
  const root = page.locator('[data-deck="网络"]');
  const expand = root.locator(".twisty");
  if (await expand.getAttribute("aria-expanded") === "true") await expand.click();
  await expect(page.getByTestId("deck-row")).toHaveCount(2);
  await expand.click();
  await expect(totals).toHaveText(["4", "0", "0"]);
  const child = page.locator('[data-deck="网络::计算机网络基础与应用"]');
  await expect(child).toBeVisible();
  const x = async (row: typeof root) => (await row.locator(".num").first().boundingBox())!.x;
  expect(await x(child)).toBe(await x(root));
  expect(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("a selected note is checked against all results at both sides of the 200-row boundary", async ({ page }) => {
  const { b } = await library(page);
  await page.evaluate(async deckId => {
    const db = window.__wenguDb!;
    const noteTypeId = (await db.listNoteTypes())[0]!.id;
    await db.addKnowledgePoints(Array.from({ length: 201 }, (_, i) => ({
      deckId, noteTypeId, fields: [`Protocol ${i} ${i ? "subset" : "first"}`, "Answer"],
    })));
  }, b);
  await page.goto("./#/browse");
  const search = page.getByTestId("browse-search");
  const count = page.getByTestId("browse-count");
  const field = page.getByTestId("field-1").locator(".fe-rich");
  for (const [filter, size] of [["Protocol", 201], ["subset", 200]] as const) {
    await search.fill("TCP");
    await page.getByTestId("browse-row").filter({ hasText: "TCP" }).click();
    await field.fill("未保存的内容");
    await search.fill(filter);
    await expect(count).toHaveAttribute("data-total", String(size));
    await expect(page.getByTestId("note-editor")).toHaveCount(0);
  }
  await search.fill("first");
  await page.getByTestId("browse-row").filter({ hasText: "Protocol 0 first" }).click();
  await expect(field).toHaveText("Answer");
  await search.fill("Protocol");
  await expect(count).toHaveAttribute("data-total", "201");
  await expect(field).toHaveText("Answer");
  await search.fill("TCP");
  await page.getByTestId("browse-row").filter({ hasText: "TCP" }).click();
  await expect(field).toHaveText("未保存的内容");
});

test("back labels follow the source and restore the search caret, list focus and deck trigger", async ({ page }) => {
  const { a } = await library(page);
  const deck = page.locator(`.deck-link[href="#/deck/${a}"]`);
  await deck.click();
  const back = page.getByTestId("page-back");
  await expect(back).toHaveAccessibleName("返回卡组");
  await back.click();
  await expect(deck).toBeFocused();
  await page.locator('.primary-nav a[href="#/browse"]').click();
  const search = page.getByTestId("browse-search");
  await search.fill("TCP");
  await expect(page.getByTestId("browse-count")).toHaveAttribute("data-total", "1");
  await search.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 2));
  await page.getByTestId("add-note").click();
  await expect(back).toHaveAccessibleName("返回笔记列表");
  await back.click();
  await expect(search).toBeFocused();
  await expect.poll(() => search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([1, 2]);
  await page.setViewportSize({ width: 320, height: 690 });
  await page.getByTestId("browse-row").click();
  await expect(back).toHaveAccessibleName("返回笔记列表");
  expect(await back.locator("span").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.goBack();
  await expect(page.getByRole("listbox")).toBeFocused();
  await expect(page.getByRole("listbox")).toHaveAttribute("aria-activedescendant", "row-0");
});

test("make and edit drafts survive a closed tab and are removed on add, save or discard", async ({ page, context }) => {
  const { b } = await library(page);
  const make = "./#/make?deck=" + b;
  await page.goto(make);
  await page.getByTestId("add-field-0").locator(".fe-rich").fill("持久草稿");
  await page.getByTestId("add-field-1").locator(".fe-rich").fill("Answer");
  await page.locator(".make-tag-input").fill("标签");
  await page.goto("./#/browse");
  await page.getByTestId("browse-row").filter({ hasText: "TCP" }).click();
  await page.getByTestId("field-1").locator(".fe-rich").fill("再次打开");
  await page.close();
  const next = await context.newPage();
  await next.goto(make);
  const front = next.getByTestId("add-field-0").locator(".fe-rich");
  await expect(front).toHaveText("持久草稿");
  await expect(next.locator(".make-tag-input")).toHaveValue("标签");
  await next.getByTestId("add-note-submit").click();
  await expect(front).toBeEmpty();
  await next.reload();
  await expect(front).toBeEmpty();
  await front.fill("放弃的草稿");
  next.once("dialog", dialog => void dialog.accept());
  await next.getByRole("button", { name: "放弃草稿" }).click();
  await next.reload();
  await expect(front).toBeEmpty();
  await next.goto("./#/browse");
  await next.getByTestId("browse-row").filter({ hasText: "TCP" }).click();
  await expect(next.getByTestId("field-1").locator(".fe-rich")).toHaveText("再次打开");
  await next.getByTestId("save-note").click();
  await expect(next.getByText("已保存", { exact: true })).toBeVisible();
  await expect(next.getByTestId("save-note")).toBeDisabled();
  expect(await next.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("wengu.draft.")))).toEqual([]);
});

test("touch targets stay usable and the formatting toolbar follows the active field", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 320, height: 690 }, hasTouch: true });
  try {
    await library(page);
    await page.locator(".top-make").tap();
    for (const i of [0, 1, 0]) {
      const field = page.getByTestId("add-field-" + i);
      await field.locator(".fe-rich").tap();
      await expect(page.getByRole("toolbar")).toHaveCount(1);
      await expect(field.getByRole("toolbar")).toBeVisible();
      for (const button of await field.getByRole("toolbar").getByRole("button").all()) {
        const box = await button.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.x + box!.width).toBeLessThanOrEqual(320);
      }
    }
    await expect(page.getByTestId("add-note-submit")).toBeInViewport();
  } finally { await page.context().close(); }
});

test("a blocked draft write warns before leaving and keeps edits in memory", async ({ page }) => {
  await library(page);
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("wengu.draft.")) throw new DOMException("No space", "QuotaExceededError");
      write.call(this, key, value);
    };
  });
  await page.locator(".top-make").click();
  const field = page.getByTestId("add-field-0").locator(".fe-rich");
  await field.fill("没有空间");
  await expect(page.getByText("本机存储不可用，关闭前请提交草稿")).toBeVisible();
  await page.getByTestId("page-back").click();
  await page.locator(".top-make").click();
  await expect(field).toHaveText("没有空间");
  expect(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
});

test("shortcut hints match navigation and adding cards, without intercepting text input", async ({ page }) => {
  await library(page);
  await expect(page.locator(".top-make kbd")).toHaveText("A");
  await expect(page.locator(".study-queue kbd")).toHaveText("Space");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toContainText("制卡与编辑");
  await page.keyboard.press("Escape");
  await page.keyboard.press("a");
  const field = page.getByTestId("add-field-0").locator(".fe-rich");
  await expect(field).toBeFocused();
  await expect(page.getByTestId("page-back").locator("kbd")).toHaveText("Esc");
  await expect(page.getByTestId("add-note-submit").locator("kbd")).toHaveText(/^(⌘ |Ctrl\+)Enter$/);
  await page.keyboard.type("a/?");
  await expect(field).toHaveText("a/?");
  await field.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await expect(field).toBeFocused();
  await page.getByTestId("make-deck").click();
  await page.keyboard.press("Escape");
  await expect(field).toBeVisible();
  await field.click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("study-overview")).toBeVisible();
  await page.keyboard.press("a");
  await expect(field).toHaveText("a/?");
  await field.press("ControlOrMeta+Enter");
  await expect(field).toBeEmpty();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("study-overview")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.getByTestId("browse-search")).toBeFocused();
  await page.getByTestId("browse-row").filter({ hasText: "a/?" }).click();
  await expect(page.getByTestId("save-note").locator("kbd")).toHaveText(/^(⌘ |Ctrl\+)S$/);
  const answer = page.getByTestId("field-1").locator(".fe-rich");
  await answer.fill("已填写");
  await answer.press("ControlOrMeta+s");
  await expect(page.getByText("已保存", { exact: true })).toBeVisible();
});

test("ratings share a neutral resting state and only the active choice shows its color", async ({ page }) => {
  await library(page);
  await page.keyboard.press("Space");
  await expect(page.getByTestId("reveal")).toBeVisible();
  await expect(page.locator(".review-exit kbd")).toHaveText("Esc");
  await page.mouse.move(0, 0);
  await page.keyboard.press("Space");
  const buttons = page.locator(".rate");
  await expect(buttons).toHaveCount(4);
  const styles = () => buttons.evaluateAll(nodes => nodes.map(el => {
    const s = getComputedStyle(el);
    return [s.color, s.backgroundColor, s.borderColor].join("/");
  }));
  const idle = await styles();
  expect(new Set(idle).size).toBe(1);
  for (const [i, name] of ["again", "hard", "good", "easy"].entries()) {
    const control = buttons.nth(i);
    const color = await control.evaluate((el, name) => {
      const sample = document.createElement("span");
      sample.style.color = "var(--c-" + name + ")";
      el.appendChild(sample);
      const color = getComputedStyle(sample).color;
      sample.remove();
      return color;
    }, name);
    await control.hover();
    await expect(control).toHaveCSS("color", color);
    await expect.poll(async () => (await styles()).filter((_, j) => j !== i)).toEqual(idle.slice(1));
  }
  await page.mouse.move(0, 0);
  await expect.poll(styles).toEqual(idle);
  await page.keyboard.press("Tab");
  await buttons.first().focus();
  await page.keyboard.press("Tab");
  await expect(buttons.nth(1)).toBeFocused();
  await expect.poll(async () => (await styles())[1]).not.toBe(idle[1]);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("reveal")).toBeVisible();
  await page.keyboard.press("z");
  await expect(page.getByText(/已撤销.*困难/)).toBeVisible();
});

test("touch ratings color on contact and reset when a gesture is cancelled", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    await library(page);
    await page.getByRole("button", { name: "开始学习" }).tap();
    await page.getByTestId("reveal").tap();
    const buttons = page.locator(".rate");
    await expect(buttons).toHaveCount(4);
    await expect(page.locator(".review kbd:visible")).toHaveCount(0);
    const colors = () => buttons.evaluateAll(nodes => nodes.map(el => getComputedStyle(el).color));
    const idle = await colors();
    expect(new Set(idle).size).toBe(1);
    const client = await page.context().newCDPSession(page);
    const rect = (await buttons.last().boundingBox())!;
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    });
    await expect.poll(async () => (await colors())[3]).not.toBe(idle[3]);
    expect((await colors()).slice(0, 3)).toEqual(idle.slice(0, 3));
    await client.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await expect.poll(colors).toEqual(idle);
    await buttons.last().tap();
    await expect(page.getByTestId("reveal")).toBeVisible();
  } finally { await page.context().close(); }
});
