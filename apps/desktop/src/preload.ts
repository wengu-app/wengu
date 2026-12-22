/**
 * Preload for the app's top-level page (sandboxed; runs only in the main frame because nodeIntegrationInSubFrames is
 * off, so the card frame never gets it). Exposes `window.wenguDesktop.onCommand`, through which the shell delivers menu
 * commands, files opened from the OS and tool calls from local agents, and `wenguDesktop.agent` to turn agent access
 * on or off and answer those calls. Nothing else of Electron or Node reaches the page.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { DesktopCommand } from "../../web/src/lib/desktop.ts";

// The shell's URL: wengu://app in a packaged build, or the dev server it was started against.
const allowed = (process.argv.find((a) => a.startsWith("--wengu-app-origin=")) ?? "").slice("--wengu-app-origin=".length);
if (window.top === window && allowed && location.origin === allowed) {
  let subscription = 0;
  contextBridge.exposeInMainWorld("wenguDesktop", {
    platform: process.platform,
    requestVoiceCapture() {
      if (!navigator.userActivation.isActive) throw new Error("Recording requires a user gesture");
      return ipcRenderer.invoke("wengu:voice");
    },
    account: (input: unknown) => ipcRenderer.invoke("wengu:account", input),
    sync: (request: unknown) => ipcRenderer.invoke("wengu:sync", request),
    watchRevisions(config: unknown, notify: (rev: number | null) => void) {
      const id = ++subscription;
      const listener = (_event: IpcRendererEvent, key: number, rev: number | null) => {
        if (key === id) notify(rev);
      };
      ipcRenderer.on("wengu:revision", listener);
      ipcRenderer.send("wengu:watch", id, config);
      return () => {
        ipcRenderer.off("wengu:revision", listener);
        if (id === subscription) ipcRenderer.send("wengu:watch", id, null);
      };
    },
    version: (process.argv.find((a) => a.startsWith("--wengu-version=")) ?? "").slice("--wengu-version=".length),
    update(action: "download" | "install") {
      ipcRenderer.send("wengu:update-action", action);
    },
    checkForUpdates: () => ipcRenderer.invoke("wengu:update-check"),
    onCommand(cb: (command: DesktopCommand) => void): () => void {
      if (typeof cb !== "function") throw new TypeError("onCommand needs a function");
      const listener = (_e: IpcRendererEvent, command: DesktopCommand) => cb(command);
      ipcRenderer.on("wengu:command", listener);
      ipcRenderer.send("wengu:ready");
      return () => {
        ipcRenderer.off("wengu:command", listener);
      };
    },
    agent: {
      /** Opens or closes the local agent socket. */
      setAccess(on: boolean): void {
        ipcRenderer.send("wengu:agent-access", on === true);
      },
      /** Answers an "agent-call" command. */
      reply(r: { id: number; ok: boolean; result?: unknown; error?: string }): void {
        ipcRenderer.send("wengu:agent-reply", r);
      },
    },
  });
}
