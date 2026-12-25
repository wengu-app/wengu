import type { MenuItemConstructorOptions as Item } from "electron";
import type { MacAction, MacMenuState } from "../../web/src/lib/desktop.ts";

export function macMenu(zh: boolean, actions: {
  name: string;
  dev: boolean;
  command(action: MacAction): void;
  check?: () => void;
  help(): void;
  website(): void;
  zoom(direction: "in" | "out" | "reset"): void;
}): Item[] {
  const t = (cn: string, en: string) => zh ? cn : en;
  const item = (id: MacAction, label: string, accelerator?: string): Item =>
    ({ id, label, accelerator, enabled: false, click: () => actions.command(id) });
  const separator: Item = { type: "separator" };
  const zoomIn = t("放大", "Zoom In");
  return [
    { label: actions.name, role: "appMenu", submenu: [
      { role: "about", label: t("关于", "About") + " " + actions.name }, separator,
      item("settings", t("设置…", "Settings…"), "Cmd+,"),
      ...(actions.check ? [{ id: "check", label: t("检查更新", "Check for Updates"), click: actions.check }] : []),
      separator, { role: "services" }, separator,
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, separator, { role: "quit" },
    ] },
    { label: t("文件", "File"), submenu: [
      item("newDeck", t("新建卡组…", "New Deck…"), "Cmd+Shift+N"),
      item("make", t("制卡…", "Add Cards…"), "Cmd+N"), separator,
      item("import", t("导入…", "Import…"), "Cmd+O"),
      item("export", t("导出…", "Export…"), "Cmd+Shift+E"), separator,
      { role: "close" },
    ] },
    { label: t("编辑", "Edit"), role: "editMenu", submenu: [
      { role: "undo" }, { role: "redo" }, separator,
      { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "pasteAndMatchStyle" },
      { role: "delete" }, { role: "selectAll" }, separator,
      item("find", t("查找笔记…", "Find Notes…"), "Cmd+F"),
      item("editNote", t("编辑笔记…", "Edit Note…")),
      separator,
      { label: t("替换", "Substitutions"), submenu: [
        { role: "showSubstitutions" }, separator, { role: "toggleSmartQuotes" },
        { role: "toggleSmartDashes" }, { role: "toggleTextReplacement" },
      ] },
      { label: t("语音", "Speech"), submenu: [{ role: "startSpeaking" }, { role: "stopSpeaking" }] },
    ] },
    { label: t("显示", "View"), submenu: [
      { id: "reload", role: "reload" },
      ...(actions.dev ? [{ role: "forceReload" as const }, { role: "toggleDevTools" as const }] : []),
      separator,
      { label: t("实际大小", "Actual Size"), accelerator: "Cmd+0", click: () => actions.zoom("reset") },
      { label: zoomIn, accelerator: "Cmd+Plus", click: () => actions.zoom("in") },
      { label: zoomIn, accelerator: "Cmd+=", visible: false, acceleratorWorksWhenHidden: true, click: () => actions.zoom("in") },
      { label: t("缩小", "Zoom Out"), accelerator: "Cmd+-", click: () => actions.zoom("out") },
      separator, { role: "togglefullscreen" },
    ] },
    { role: "windowMenu", label: t("窗口", "Window") },
    { role: "help", label: t("帮助", "Help"), submenu: [
      { id: "helpGuide", label: t("温故使用帮助", "Wengu Help"), click: actions.help },
      item("shortcuts", t("键盘快捷键", "Keyboard Shortcuts")),
      separator, { label: t("访问温故官网", "Visit Wengu Website"), click: actions.website },
    ] },
  ];
}

export function macAvailability(state: MacMenuState, ready: boolean, updating: boolean) {
  const active = ready && !state.blocked;
  const library = active && state.library;
  return {
    settings: active, helpGuide: active, shortcuts: active, reload: active, check: active && !updating,
    import: library, export: library, newDeck: library, make: library, find: library,
    editNote: active && state.canEdit,
  };
}
