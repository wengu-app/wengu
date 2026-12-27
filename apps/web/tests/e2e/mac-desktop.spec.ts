import { test, expect, type Page } from "@playwright/test";
import type { DesktopCommand, MacMenuState, WenguDesktop } from "../../src/lib/desktop.ts";
import { openApp, waitSide } from "./helpers.ts";

declare global {
  interface Window {
    menuState: MacMenuState;
    dispatchMac: (command: DesktopCommand) => void;
    finishSave?: (result: "completed" | "cancelled" | "interrupted") => void;
    confirmArgs: string[];
  }
}

async function desktop(page: Page, platform = "darwin") {
  await page.addInitScript(platform => {
    if (window.top !== window) return;
    localStorage.setItem("wengu.started", "1");
    const listeners = new Set<(command: DesktopCommand) => void>();
    window.dispatchMac = command => listeners.forEach(fn => fn(command));
    // Deliberately expose the same bridge on all platforms to catch missing OS guards.
    const unused = () => { throw new Error("Unexpected desktop call"); };
    window.wenguDesktop = {
      requestVoiceCapture: unused, account: unused, sync: unused, watchRevisions: unused,
      platform,
      onCommand(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      mac: {
        setMenu(state) { window.menuState = state; },
        systemLanguage: "zh",
        async confirm(...args) { window.confirmArgs = args; return false; },
        save: () => new Promise(resolve => { window.finishSave = resolve; }),
      },
    } satisfies WenguDesktop;
  }, platform);
  await openApp(page);
  await expect(page.getByTestId("welcome-create-deck")).toBeVisible();
}

test("Mac commands follow language, route, modal state and focus", async ({ page }) => {
  await desktop(page);
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "settings" }));
  const picker = page.getByTestId("lang-setting");
  await picker.getByText("Match the System").click();
  await expect(picker).toContainText("跟随系统");
  await expect.poll(() => page.evaluate(() => window.menuState.lang)).toBe("zh");
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "newDeck" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("新建卡组");
  await expect.poll(() => page.evaluate(() => window.menuState.blocked)).toBe(true);
  await dialog.getByRole("textbox").fill("Biology");
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(page.getByTestId("deck-plan")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.menuState.blocked)).toBe(false);
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "find" }));
  await expect(page.getByTestId("browse-search")).toBeFocused();
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "shortcuts" }));
  await expect(dialog).toContainText("⇧⌘C");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "make" }));
  await expect(page.getByTestId("make-create-deck")).toHaveText("新建卡组…");
});

test("Mac Find opens the hidden search field in a narrow note editor", async ({ page }) => {
  await desktop(page);
  await page.setViewportSize({ width: 640, height: 680 });
  const note = await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Biology");
    const noteTypeId = await db.createStockNoteType("basic");
    const { id } = await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["A", "B"] });
    return { id, deckId };
  });
  await page.goto(`./#/browse?deck=${note.deckId}&note=${note.id}`);
  await expect(page.getByTestId("note-editor")).toBeVisible();
  await expect(page.getByTestId("browse-search")).not.toBeVisible();
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "find" }));
  await expect(page.getByTestId("browse-search")).toBeFocused();
  expect(new URL(page.url()).hash).toBe(`#/browse?deck=${note.deckId}`);
});

test("Mac saves wait for completion and handle cancellation, retries and interruption", async ({ page }) => {
  await desktop(page);
  await page.evaluate(() => window.dispatchMac({ type: "export" }));
  const go = page.getByTestId("export-go");
  const done = page.getByTestId("export-done");
  for (const result of ["cancelled", "interrupted", "completed"] as const) {
    await go.click();
    await page.waitForFunction(() => !!window.finishSave);
    await expect(done).toHaveCount(0);
    await expect(go).toBeDisabled();
    await page.evaluate(value => { window.finishSave!(value); delete window.finishSave; }, result);
    if (result === "interrupted") await expect(page.getByRole("alert")).toBeVisible();
    if (result !== "completed") await expect(go).toBeEnabled();
  }
  await expect(done).toBeVisible();
  await page.getByText("Save Again…").click();
  await page.waitForFunction(() => !!window.finishSave);
  await expect(done).toHaveCount(0);
  await page.evaluate(() => window.finishSave!("completed"));
  await expect(done).toBeVisible();
});

test("Mac review keeps redo separate, restores menu focus and names destructive confirmations", async ({ page }) => {
  await desktop(page);
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Biology");
    const noteTypeId = await db.createStockNoteType("basic");
    await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["Question", "Answer"] });
  });
  await page.reload();
  const trigger = page.locator(".menu-trigger").first();
  await trigger.focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Export This Deck…" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.goto("./#/review");
  await waitSide(page, "question");
  await expect.poll(() => page.evaluate(() => window.menuState.canEdit)).toBe(true);
  const openFlags = async () => {
    await page.getByRole("button", { name: "Flag", exact: true }).click();
    // Wait for the menu above the isolated card frame to finish painting.
    await page.getByRole("menu").evaluate(async menu => {
      await Promise.all(menu.getAnimations().map(animation => animation.finished));
      await new Promise(requestAnimationFrame);
    });
  };
  await openFlags();
  await expect(page.getByRole("menuitemradio", { name: "No Flag" })).toBeChecked();
  await page.keyboard.press("e");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".review-stage").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await waitSide(page, "question");
  await openFlags();
  await page.getByRole("menuitemradio", { name: "Red" }).click();
  await expect(page.getByText("Flag set")).toBeVisible();
  await page.keyboard.press("Meta+Shift+z");
  await openFlags();
  await expect(page.getByRole("menuitemradio", { name: "Red" })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+z");
  await expect(page.getByText(/Undone:/)).toBeVisible();
  await page.evaluate(() => window.dispatchMac({ type: "menu", action: "editNote" }));
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Edit Note");
  await dialog.locator('[contenteditable="true"]').first().fill("Changed");
  await dialog.getByText("Discard Changes…").click();
  expect(await page.evaluate(() => window.confirmArgs)).toEqual(["Discard unsaved changes?", "Discard", "Cancel"]);
  await expect(dialog).toContainText("Changed");
});

for (const platform of ["linux", "win32"]) {
  test(platform + " retains existing controls and download flow", async ({ page }) => {
    await desktop(page, platform);
    await expect(page.getByTestId("welcome-create-deck")).toContainText("Make your first card");
    await page.evaluate(() => window.dispatchMac({ type: "export" }));
    await expect(page.getByTestId("export-go")).toHaveText("Export .wgpkg");
    const download = page.waitForEvent("download");
    await page.getByTestId("export-go").click();
    expect((await download).suggestedFilename()).toMatch(/\.wgpkg$/);
    await expect(page.getByTestId("export-done")).toBeVisible();
    expect(await page.evaluate(() => window.menuState)).toBeUndefined();
  });
}
