/**
 * Wengu desktop shell: serves the web build (apps/web/dist) from wengu://app and shows it in one hardened window.
 *
 * Environment (all optional):
 *   WENGU_DEV_URL         development only: load this dev-server URL instead of the built files.
 *   WENGU_WEB_DIST        development only: the web build to serve (default ../web/dist).
 *   WENGU_USER_DATA_DIR   where the profile (collection, settings, window state) lives; default <appData>/Wengu.
 *   WENGU_DOWNLOAD_DIR    save exports here without asking (automation); default: a native save dialog.
 *   WENGU_DEVTOOLS=1      allow DevTools in a packaged build.
 *   WENGU_DEBUG=1, WENGU_TIMING=1   log IPC/permission/download decisions, or startup timing, to stdout.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage, session, shell, type IpcMainEvent, type MenuItemConstructorOptions } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { APP_ORIGIN, APP_URL, handleAppScheme, registerSchemePrivileges } from "./protocol.ts";
import { syncRequest, watchRevisions, type Connection, type SyncRequest } from "../../web/src/lib/syncTransport.ts";
import { accountCookie, accountRequest } from "./account.ts";
import type { AccountRequest } from "../../web/src/lib/syncTransport.ts";
import { chatAgents, chatErrors, isChatApi, maxPrompt, type ChatApiConfig, type ChatProvider, type ChatPrompt, type ChatError } from "../../web/src/lib/reviewChat.ts";
import { listReviewAgents, runReviewAgent } from "./reviewAgent.ts";
import { runReviewApi } from "../../web/src/lib/reviewApi.ts";
import { ReviewApiStore } from "./reviewApiStore.ts";
import { AgentBridge } from "./agentBridge.ts";
import type { AgentAnswer, AgentCall, AgentReply } from "../../web/src/agent/tools.ts";
import { macAvailability, macMenu } from "./macMenu.ts";
import type { MacAction, MacMenuState, UpdateCheck } from "../../web/src/lib/desktop.ts";
import { applyCommandLineHardening, hardenSession, hardenWebContents, isAppUrl, requestVoiceCapture, type AppOrigins } from "./security.ts";
import { watchCardFrames } from "./frameWatchdog.ts";
import { initialBounds, loadWindowState, MIN_SIZE, trackWindowState } from "./windowState.ts";

const t0 = Date.now();
const debug = (msg: string) => {
  if (process.env.WENGU_DEBUG === "1") console.log(`[wengu] ${msg}`);
};
const DISPLAY_NAME = "温故";
const WEBSITE = "https://wengu.dev";
const ANKI_EXT = /\.(apkg|colpkg|wgpkg)$/i;
/** Height of the web app's title bar in CSS pixels; keep in step with --titlebar-h in apps/web/src/styles/app.css. */
const TITLEBAR_HEIGHT = 56;
/** macOS draws the traffic lights 14 points tall at any page zoom. */
const WINDOW_BUTTON_RADIUS = 7;
const WINDOW_BUTTON_X = 20;

const devUrl = !app.isPackaged && process.env.WENGU_DEV_URL ? new URL(process.env.WENGU_DEV_URL) : null;
const origins: AppOrigins = { app: APP_ORIGIN, dev: devUrl ? devUrl.origin : null };
const startUrl = devUrl ? devUrl.href : APP_URL;
const webRoot = app.isPackaged ? path.join(app.getAppPath(), "web") : path.resolve(process.env.WENGU_WEB_DIST ?? path.join(__dirname, "../../web/dist"));

// ------------------------------------------------------------------------------------------------- before ready

// The profile lives in a stable, ASCII-named directory, whatever the display name: <appData>/Wengu
// (~/.config/Wengu, ~/Library/Application Support/Wengu, %APPDATA%\Wengu). Development uses its own.
// macOS shows app.name in the app menu ("Quit 温故"), matching the bundle's CFBundleName.
app.setName(process.platform === "darwin" ? DISPLAY_NAME : "Wengu");
// `--wengu-profile=<dir>` does the same as WENGU_USER_DATA_DIR (for launches without custom env, e.g. `open --args`).
const profileArg = process.argv.find((a) => a.startsWith("--wengu-profile="))?.slice("--wengu-profile=".length);
const profileDir = profileArg || process.env.WENGU_USER_DATA_DIR;
app.setPath("userData", profileDir ? path.resolve(profileDir) : path.join(app.getPath("appData"), app.isPackaged ? "Wengu" : "Wengu-dev"));
if (process.platform === "win32") app.setAppUserModelId("dev.wengu.app");

registerSchemePrivileges();
applyCommandLineHardening(origins);

if (!app.requestSingleInstanceLock()) {
  // One instance per profile: the database is held by one window (a Web Lock), so a second launch hands its files to
  // the first one and quits.
  app.quit();
} else {
  main();
}

function main(): void {
  let win: BrowserWindow | null = null;
  let updates: ReturnType<typeof import("./updates.ts").startUpdates> | undefined;
  let rendererReady = false;
  const mac = process.platform === "darwin";
  let systemLanguage: "en" | "zh" = "en";
  let menuState: MacMenuState = { lang: "en", blocked: true, library: false, canEdit: false };
  const chinese = () => mac && menuState.lang === "zh";
  let choosing = false;
  let reading = false;
  let checking = false;
  function availability() {
    const phase = updates?.state.phase;
    const busy = checking || phase === "downloading" || phase === "ready" || phase === "installing";
    return macAvailability(menuState, rendererReady && !choosing && !reading, busy);
  }
  function refreshMenu() {
    if (!mac) return;
    const menu = Menu.getApplicationMenu();
    for (const [id, enabled] of Object.entries(availability())) {
      const item = menu?.getMenuItemById(id);
      if (item && item.enabled !== enabled) item.enabled = enabled;
    }
  }
  const pending: string[] = [];

  /** `.apkg`/`.colpkg`/`.wgpkg` paths in a command line (first launch or a second instance). */
  const filesIn = (argv: string[], cwd: string): string[] =>
    argv
      .slice(1)
      .filter((a) => !a.startsWith("-") && ANKI_EXT.test(a))
      .map((a) => path.resolve(cwd, a))
      .filter((p) => {
        try {
          return statSync(p).isFile();
        } catch {
          return false;
        }
      });

  const send = (command: unknown) => win?.webContents.send("wengu:command", command);

  async function importPath(file: string): Promise<void> {
    reading = true;
    refreshMenu();
    try {
      const bytes = await readFile(file);
      // Do not dispatch a second Finder open before the first dialog mounts.
      if (mac) menuState.blocked = true;
      send({ type: "import", file: { name: path.basename(file), bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) } });
    } catch (e) {
      if (win) void dialog.showMessageBox(win, { type: "error", message: chinese() ? `无法读取“${path.basename(file)}”` : `Could not read ${path.basename(file)}`, detail: String(e) });
    } finally {
      reading = false;
      refreshMenu();
      if (mac) flush();
    }
  }

  function flush(): void {
    if (!rendererReady || !win || (mac && (reading || menuState.blocked))) return;
    // One import at a time: the app shows one import dialog. Extra files opened at once are ignored.
    const next = pending.shift();
    pending.length = 0;
    if (next) void importPath(next);
  }

  function openFiles(files: string[]): void {
    debug(`open files ${JSON.stringify(files)} (renderer ready: ${rendererReady})`);
    if (files.length === 0) return;
    pending.push(...files);
    flush();
  }

  function focus(): void {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  openFiles(filesIn(process.argv.slice(app.isPackaged ? 0 : 1), process.cwd()));
  app.on("second-instance", (_e, argv, cwd) => {
    focus();
    openFiles(filesIn(argv.slice(app.isPackaged ? 0 : 1), cwd));
  });
  // macOS: Finder "Open With", dropping on the Dock icon (may arrive before `ready`).
  app.on("open-file", (e, file) => {
    e.preventDefault();
    if (ANKI_EXT.test(file) && existsSync(file)) openFiles([file]);
  });

  /** IPC only from the app's own top-level page. */
  const fromApp = (e: Pick<IpcMainEvent, "senderFrame" | "sender">) => {
    const f = e.senderFrame;
    const main = win?.webContents.mainFrame;
    return !!win && !!f && !!main && e.sender === win.webContents && f.processId === main.processId && f.routingId === main.routingId && isAppUrl(f.url, origins);
  };
  if (mac) {
    ipcMain.on("wengu:menu", (e, next: MacMenuState) => {
      if (!fromApp(e) || !next || (next.lang !== "zh" && next.lang !== "en") ||
        [next.library, next.blocked, next.canEdit].some(v => typeof v !== "boolean")) return;
      const rebuild = menuState.lang !== next.lang;
      menuState = next;
      if (rebuild) buildMenu();
      refreshMenu();
      flush();
    });
    ipcMain.handle("wengu:confirm", async (e, message: string, action: string, cancel: string) => {
      if (!fromApp(e) || !win || ![message, action, cancel].every(s => typeof s === "string" && s.length > 0)) return false;
      const result = await dialog.showMessageBox(win, {
        type: "question", message, buttons: [cancel, action], defaultId: 0, cancelId: 0, noLink: true,
      });
      return result.response === 1;
    });
  }
  ipcMain.handle("wengu:voice", (e) => {
    if (!fromApp(e)) throw new Error("Only the editor can record audio");
    requestVoiceCapture(e.sender);
  });
  ipcMain.handle("wengu:account", (e, input: AccountRequest) => {
    if (!fromApp(e)) throw new Error("Only the application can sign in");
    return accountRequest(input);
  });
  ipcMain.handle("wengu:sync", (e, request: SyncRequest) => {
    if (!fromApp(e)) throw new Error("Only the application can sync");
    const cookie = accountCookie(request.space);
    if (request.space && !cookie) return { status: 401, bytes: new Uint8Array() };
    return syncRequest(request, cookie);
  });
  let stopWatch: (() => void) | undefined;
  ipcMain.on("wengu:watch", (e, id: number, config: Connection | null) => {
    if (!fromApp(e) || !Number.isSafeInteger(id)) return;
    stopWatch?.();
    stopWatch = config ? watchRevisions(config, (rev) => {
      if (fromApp(e)) e.sender.send("wengu:revision", id, rev);
    }, accountCookie(config.space)) : undefined;
  });
  // Review chat never grants an external process access to the collection.
  let chat: { id: number; controller: AbortController } | undefined;
  const stopChat = () => {
    chat?.controller.abort();
    chat = undefined;
  };
  const apiStore = new ReviewApiStore(app.getPath("userData"), safeStorage);
  ipcMain.handle("wengu:chat-list", async (e) => {
    if (!fromApp(e)) return { agents: [], apis: [] };
    return { agents: await listReviewAgents(), apis: apiStore.list() };
  });
  ipcMain.handle("wengu:chat-configure", (e, action: string, value: ChatApiConfig | string) => {
    if (!fromApp(e)) return "apiRequest";
    try {
      if (action === "save" && typeof value === "object") apiStore.save(value);
      else if (action === "remove" && isChatApi(value)) apiStore.remove(value);
      else return "apiRequest";
      return null;
    } catch (error) {
      return ["apiKey", "apiModel", "apiUrl", "apiRequest"].find(code => error instanceof Error && error.message === code) ?? "apiStorage";
    }
  });
  ipcMain.on("wengu:chat-stop", (e, id: number) => {
    if (fromApp(e) && chat?.id === id) stopChat();
  });
  ipcMain.handle("wengu:chat-ask", async (e, id: number, agent: ChatProvider, prompt: ChatPrompt, revision?: string): Promise<ChatError | { reply: string }> => {
    if (!fromApp(e) || !Number.isSafeInteger(id) || typeof agent !== "string" || !(isChatApi(agent) || Object.hasOwn(chatAgents, agent)) ||
        typeof prompt?.instructions !== "string" || typeof prompt.input !== "string" || !prompt.input.trim() ||
        prompt.instructions.length + prompt.input.length > maxPrompt) return "failed";
    stopChat();
    const controller = new AbortController();
    chat = { id, controller };
    try {
      let reply = "";
      const onDelta = (part: string) => {
        reply += part;
        if (chat?.controller === controller && fromApp(e)) e.sender.send("wengu:chat-delta", id, part);
      };
      if (isChatApi(agent)) {
        const config = apiStore.get(agent);
        if (!config || config.revision !== revision) return "apiChanged";
        await runReviewApi(config, prompt, controller.signal, onDelta);
      } else {
        await runReviewAgent(agent, prompt.instructions + "\n\n" + prompt.input, controller.signal, onDelta);
      }
      return chat?.controller === controller && fromApp(e) ? { reply } : "cancelled";
    } catch (error) {
      return chatErrors.find(code => error instanceof Error && error.message === code) ?? "failed";
    } finally {
      if (chat?.controller === controller) chat = undefined;
    }
  });
  app.on("will-quit", stopChat);

  // ----------------------------------------------------------------------------------------- agent access (MCP)

  let nextCall = 1;
  const calls = new Map<number, (r: AgentAnswer) => void>();
  const failCalls = (error: string) => {
    for (const done of calls.values()) done({ ok: false, error });
    calls.clear();
  };
  const bridge = new AgentBridge(
    app.getPath("userData"),
    (call) =>
      new Promise((resolve) => {
        if (!win || !rendererReady) return resolve({ ok: false, error: "Wengu is starting up; try again in a moment." });
        const id = nextCall++;
        const timer = setTimeout(() => {
          calls.delete(id);
          resolve({ ok: false, error: "Wengu did not answer in time." });
        }, 110_000);
        calls.set(id, (r) => {
          clearTimeout(timer);
          resolve(r);
        });
        send({ type: "agent-call", call: { ...call, id } satisfies AgentCall });
      }),
    debug,
  );
  ipcMain.on("wengu:agent-access", (e, on: unknown) => {
    if (!fromApp(e) || typeof on !== "boolean") return;
    bridge.setEnabled(on);
    // Local discovery for agents. No commands, profile paths or secrets go on the website.
    const file = path.join(app.getPath("userData"), "agent.json");
    try {
      if (on) {
        const [command, ...args] = mcpCommand();
        writeFileSync(file + ".tmp", JSON.stringify({ command, args }), { mode: 0o600 });
        renameSync(file + ".tmp", file);
      } else rmSync(file, { force: true });
    } catch (error) {
      console.warn("[wengu] agent discovery unavailable", error);
    }
  });
  ipcMain.on("wengu:agent-reply", (e, r: AgentReply) => {
    if (!fromApp(e) || !r || typeof r.id !== "number") return;
    const done = calls.get(r.id);
    calls.delete(r.id);
    done?.(r.ok ? { ok: true, result: r.result } : { ok: false, error: String(r.error) });
  });
  app.on("will-quit", () => bridge.close());

  ipcMain.on("wengu:update-action", (e, action: unknown) => {
    if (!fromApp(e)) return;
    if (action === "download") void updates?.download();
    if (action === "install") updates?.install();
  });
  // Settings → Check for updates. Unpackaged and MCP processes have no updater.
  ipcMain.handle("wengu:update-check", (e): Promise<UpdateCheck> | UpdateCheck => {
    if (!fromApp(e)) throw new Error("Only the application can check for updates");
    return updates ? updates.check() : { status: "unavailable" };
  });

  ipcMain.on("wengu:ready", (e) => {
    debug(`ready from ${e.senderFrame?.url} accepted=${fromApp(e)}`);
    if (!fromApp(e)) return;
    rendererReady = true;
    refreshMenu();
    if (updates) send({ type: "update", state: updates.state });
    flush();
  });

  async function chooseImport(): Promise<void> {
    if (!win) return;
    const r = await dialog.showOpenDialog(win, {
      title: chinese() ? "导入" : "Import",
      properties: ["openFile"],
      filters: [
        { name: chinese() ? "温故与 Anki 卡组包" : "Wengu and Anki deck packages", extensions: ["wgpkg", "apkg", "colpkg"] },
        { name: chinese() ? "所有文件" : "All files", extensions: ["*"] },
      ],
    });
    if (!r.canceled && r.filePaths[0]) openFiles([r.filePaths[0]]);
  }

  function buildMenu(): void {
    if (mac) {
      const command = async (action: MacAction) => {
        if (!availability()[action]) return;
        if (action === "import") {
          choosing = true;
          refreshMenu();
          try { await chooseImport(); }
          finally { choosing = false; refreshMenu(); }
        } else send(action === "export" ? { type: "export" } : { type: "menu", action });
      };
      const check = async () => {
        if (!availability().check) return;
        checking = true;
        refreshMenu();
        try { await updates?.checkFromMenu(chinese()); }
        finally { checking = false; refreshMenu(); }
      };
      Menu.setApplicationMenu(Menu.buildFromTemplate(macMenu(chinese(), {
        name: DISPLAY_NAME, dev: !app.isPackaged, zoom, command, check: updates ? check : undefined,
        help: () => {
          if (!win) return;
          void dialog.showMessageBox(win, {
            message: chinese() ? "开始使用温故" : "Get Started with Wengu",
            detail: chinese()
              ? "在“文件”里新建卡组并制卡，或导入 Anki 卡组。\n\n从卡组页开始学习。按空格显示答案，再按 1 到 4 评分。温故会根据评分安排下次复习。\n\n按 ⌘F 查找笔记。要备份卡片和复习记录，请从“文件”菜单选择“导出…”。"
              : "Use File to create a deck and add cards, or import an Anki deck.\n\nStart studying from Decks. Press Space to reveal the answer, then 1–4 to rate it. Your rating determines the next review.\n\nPress ⌘F to find notes. To back up cards and review history, choose File → Export…",
          });
        },
        website: () => void shell.openExternal(WEBSITE),
      })));
      refreshMenu();
      return;
    }
    const dev = !app.isPackaged;
    const template: MenuItemConstructorOptions[] = [
      {
        label: "&File",
        submenu: [
          { id: "import", label: "&Import…", accelerator: "CmdOrCtrl+O", click: () => void chooseImport() },
          { id: "export", label: "&Export…", accelerator: "CmdOrCtrl+Shift+E", click: () => send({ type: "export" }) },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "&View",
        submenu: [
          { role: "reload" },
          ...(dev ? [{ role: "forceReload" as const }, { role: "toggleDevTools" as const }] : []),
          { type: "separator" },
          // Electron's zoom roles, minus the role (a role ignores `click`), so the traffic lights follow the zoom.
          { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: () => zoom("reset") },
          { label: "Zoom In", accelerator: "CmdOrCtrl+Plus", click: () => zoom("in") },
          // Ctrl+= as in browsers (Ctrl+Plus is Ctrl+Shift+= on most layouts)
          { label: "Zoom In", accelerator: "CmdOrCtrl+=", visible: false, acceleratorWorksWhenHidden: true, click: () => zoom("in") },
          { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => zoom("out") },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          ...(updates ? [{ label: app.getLocale().startsWith("zh") ? "检查更新…" : "Check for Updates…", click: () => void updates?.checkFromMenu() }] : []),
          { label: "wengu.dev", click: () => void shell.openExternal(WEBSITE) },
          { role: "about" },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  /**
   * Centre the macOS traffic lights on the title bar. The bar is TITLEBAR_HEIGHT CSS pixels tall (--titlebar-h in
   * app.css) and grows with page zoom; the buttons stay 14 points whatever the zoom, so recompute after each zoom.
   */
  function syncWindowButtons(w: BrowserWindow): void {
    if (process.platform !== "darwin" || w.isDestroyed() || w.isFullScreen()) return;
    w.setWindowButtonPosition({ x: WINDOW_BUTTON_X, y: Math.round((TITLEBAR_HEIGHT * w.webContents.getZoomFactor()) / 2 - WINDOW_BUTTON_RADIUS) });
  }

  function zoom(direction: "in" | "out" | "reset"): void {
    const w = BrowserWindow.getFocusedWindow() ?? win;
    if (!w || w.isDestroyed()) return;
    const wc = w.webContents;
    wc.setZoomLevel(direction === "reset" ? 0 : wc.getZoomLevel() + (direction === "in" ? 0.5 : -0.5));
    syncWindowButtons(w);
  }

  function createWindow(): void {
    const state = loadWindowState(app.getPath("userData"));
    const dark = nativeTheme.shouldUseDarkColors;
    win = new BrowserWindow({
      ...initialBounds(state),
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: DISPLAY_NAME,
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
      // On Linux pure transparent black falls back to the system title-bar background.
      trafficLightPosition: { x: WINDOW_BUTTON_X, y: TITLEBAR_HEIGHT / 2 - WINDOW_BUTTON_RADIUS },
      titleBarOverlay: process.platform === "linux" ? { color: "#01000000", symbolColor: dark ? "#e4e2dc" : "#57544c", height: TITLEBAR_HEIGHT } : true,
      autoHideMenuBar: true,
      backgroundColor: dark ? "#141311" : "#f7f4ee",
      ...(process.platform === "linux" ? { icon: path.join(__dirname, "../resources/icons/512x512.png") } : {}),
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        additionalArguments: [...(mac ? [`--wengu-lang=${systemLanguage}`] : []), `--wengu-app-origin=${devUrl ? devUrl.origin : APP_ORIGIN}`, `--wengu-version=${app.getVersion()}`],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        experimentalFeatures: false,
        webviewTag: false,
        navigateOnDragDrop: false,
        spellcheck: false,
        safeDialogs: true,
        enableWebSQL: false,
        devTools: !app.isPackaged || process.env.WENGU_DEVTOOLS === "1",
      },
    });
    trackWindowState(win, app.getPath("userData"));
    const appBase = devUrl ? devUrl.origin : APP_ORIGIN;
    watchCardFrames(
      win,
      (u) => u.startsWith(`${appBase}/card-frame.html`) || u.startsWith(`${appBase}/visual-frame.html`) || u.startsWith(`${appBase}/offline-visual-frame.html`),
      (m) => console.warn(`[wengu] ${m}`),
      debug,
    );
    if (state.maximized) win.maximize();
    if (state.fullscreen) win.setFullScreen(true);

    const wc = win.webContents;
    wc.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        stopChat();
        stopWatch?.();
        rendererReady = false;
        menuState.blocked = true;
        refreshMenu();
        failCalls("Wengu reloaded; try again.");
      }
    });
    wc.on("render-process-gone", () => {
      stopChat();
      stopWatch?.();
      rendererReady = false;
      refreshMenu();
      failCalls("Wengu's window stopped; try again.");
    });
    // Chromium keeps the zoom level per origin across reloads, and macOS resets the buttons after full screen.
    wc.on("did-finish-load", () => win && syncWindowButtons(win));
    win.on("leave-full-screen", () => win && syncWindowButtons(win));
    win.once("ready-to-show", () => {
      win?.show();
      if (process.env.WENGU_TIMING === "1") console.log(`[wengu] ready-to-show ${Date.now() - t0} ms after main start`);
    });
    win.on("closed", () => {
      stopChat();
      stopWatch?.();
      win = null;
      rendererReady = false;
    });
    void win.loadURL(startUrl);
  }

  /**
   * Locates the standalone Go MCP proxy (`wengu-mcp[.exe]`).
   * On AppImage, `process.resourcesPath` is a temporary mount that vanishes when the app exits, so copy the binary
   * into the profile directory atomically and point agents at that stable path.
   */
  function mcpExecutable(): string {
    const bin = process.platform === "win32" ? "wengu-mcp.exe" : "wengu-mcp";
    if (!app.isPackaged) {
      const osKey = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : process.platform;
      return path.join(app.getAppPath(), "out", "mcp", `${osKey}-${process.arch}`, bin);
    }
    const bundled = path.join(process.resourcesPath, bin);
    if (!process.env.APPIMAGE) return bundled;
    const stable = path.join(app.getPath("userData"), bin);
    try {
      const src = readFileSync(bundled);
      let same = false;
      try {
        same = readFileSync(stable).equals(src);
      } catch {
        /* missing or unreadable */
      }
      if (!same) {
        mkdirSync(path.dirname(stable), { recursive: true, mode: 0o700 });
        const tmp = `${stable}.tmp.${process.pid}`;
        writeFileSync(tmp, src, { mode: 0o755 });
        renameSync(tmp, stable);
      }
      return stable;
    } catch (e) {
      console.warn(`[wengu] could not install wengu-mcp for AppImage: ${String(e)}`);
      return bundled;
    }
  }

  /** How agents start the MCP server for this profile: [executable, ...args]. */
  function mcpCommand(): string[] {
    const profile = profileDir || !app.isPackaged ? [`--wengu-profile=${app.getPath("userData")}`] : [];
    return [mcpExecutable(), ...profile];
  }

  app.on("window-all-closed", () => app.quit());
  app.on("activate", () => {
    if (!win && app.isReady()) createWindow();
  });

  app.whenReady().then(async () => {
    if (mac) {
      const preferred = app.getPreferredSystemLanguages().find(l => /^(zh|en)\b/i.test(l));
      systemLanguage = /^zh/i.test(preferred ?? app.getLocale()) ? "zh" : "en";
      menuState.lang = systemLanguage;
    }
    app.setAboutPanelOptions({ applicationName: DISPLAY_NAME, applicationVersion: app.getVersion(), website: WEBSITE, copyright: "AGPL-3.0-or-later" });
    if (!devUrl) handleAppScheme(webRoot);
    app.on("session-created", (ses) => void hardenSession(ses, origins, chinese));
    await hardenSession(session.defaultSession, origins, chinese);
    // Every web contents (our window, and anything that should never exist: webviews, popups) gets the same policy.
    app.on("web-contents-created", (_e, contents) => hardenWebContents(contents, origins));
    if (app.isPackaged && existsSync(path.join(process.resourcesPath, "app-update.yml"))) {
      const { startUpdates } = await import("./updates.ts");
      updates = startUpdates(() => win, state => { send({ type: "update", state }); refreshMenu(); });
    }
    buildMenu();
    createWindow();
  });
}
