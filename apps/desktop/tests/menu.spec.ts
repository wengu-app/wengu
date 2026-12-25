/**
 * The native menu's File → Import… / Export… wiring (dev shell only: it drives the main process through Playwright's
 * Electron support, which needs the Node inspector that packaged builds switch off with a fuse). Keyboard
 * accelerators themselves are delivered by the OS menu and cannot be synthesised over CDP.
 */
import { _electron as electron, expect, test } from "@playwright/test";

import { closeImportDialog, DESKTOP, fixture, newProfile } from "./launch.ts";

test.skip(!!process.env.WENGU_APP_EXECUTABLE, "dev shell only");

test("File → Import… opens the native dialog and imports the chosen file; File → Export… opens the export dialog", async () => {
  const app = await electron.launch({
    args: [DESKTOP, ...(process.env.WENGU_TEST_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])],
    env: { ...process.env, DISPLAY: process.env.DISPLAY ?? ":1", WENGU_USER_DATA_DIR: newProfile() } as Record<string, string>,
  });
  try {
    const page = await app.firstWindow();
    await page.evaluate(() => {
      localStorage.setItem("wengu.settings.v1", JSON.stringify({ lang: "en", theme: "light" }));
    });
    await page.reload();
    await expect(page.getByTestId("welcome")).toBeVisible();
    if (process.platform === "darwin") {
      await page.getByTestId("start-local").click();
      await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("import")!.enabled)).toBe(true);
    }
    const labels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => `${i.label}: ${i.submenu?.items.map((s) => s.label || s.role || "—").join(", ")}`));
    console.log("menu:\n  " + labels.join("\n  "));
    // the native open dialog answers with the fixture
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as typeof dialog.showOpenDialog;
    }, fixture("full-latest.apkg"));
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("import")!.click());
    await expect(page.getByTestId("import-summary")).toBeVisible({ timeout: 60_000 });
    await closeImportDialog(page);
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById("export")!.click());
    await expect(page.getByTestId("export-dialog")).toBeVisible();
  } finally {
    await app.close();
  }
});

test("Mac template localizes commands, preserves roles and gates modal actions", async () => {
  const { macMenu, macAvailability } = await import("../src/macMenu.ts");
  const calls: string[] = [];
  const actions = {
    name: "温故", dev: false, command: (id: string) => { calls.push(id); },
    check() {}, help() {}, website() {}, zoom() {},
  };
  const cn = macMenu(true, actions);
  const en = macMenu(false, actions);
  const children = (menu: typeof cn, index: number) => menu[index]!.submenu as typeof cn;
  expect(cn.map(m => m.label)).toEqual(["温故", "文件", "编辑", "显示", "窗口", "帮助"]);
  expect(children(cn, 0).slice(0, 4).map(i => i.label ?? i.type)).toEqual(["关于 温故", "separator", "设置…", "检查更新"]);
  expect(children(en, 0).find(i => i.id === "settings")).toMatchObject({ label: "Settings…", accelerator: "Cmd+," });
  expect(children(cn, 1).find(i => i.id === "import")?.label).toBe("导入…");
  expect(children(en, 1).find(i => i.id === "export")?.label).toBe("Export…");
  expect(children(en, 2).find(i => i.id === "find")?.accelerator).toBe("Cmd+F");
  expect(children(cn, 2).some(i => i.role === "redo")).toBe(true);
  expect(children(cn, 5).some(i => i.id === "check")).toBe(false);
  expect(children(cn, 5).some(i => i.id === "helpGuide")).toBe(true);
  const find = children(en, 2).find(i => i.id === "find")!;
  expect(find.click).toBeDefined();
  Reflect.apply(find.click!, undefined, []);
  expect(calls).toEqual(["find"]);
  const state = { lang: "en" as const, library: true, canEdit: false, blocked: false };
  expect(macAvailability(state, false, false).import).toBe(false);
  expect(macAvailability(state, true, false)).toMatchObject({ settings: true, export: true, editNote: false, check: true });
  expect(macAvailability({ ...state, blocked: true }, true, false)).toMatchObject({ settings: false, export: false, import: false });
  expect(macAvailability({ ...state, library: false, canEdit: true }, true, true)).toMatchObject({ editNote: true, make: false, check: false });
});
