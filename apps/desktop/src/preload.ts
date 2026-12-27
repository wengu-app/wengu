/**
 * Preload for the app's top-level page (sandboxed; runs only in the main frame because nodeIntegrationInSubFrames is
 * off, so the card frame never gets it). Exposes `window.wenguDesktop.onCommand`, through which the shell delivers menu
 * commands, files opened from the OS and tool calls from local agents, and `wenguDesktop.agent` to turn agent access
 * on or off and answer those calls. Nothing else of Electron or Node reaches the page.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { DesktopCommand, WenguDesktop } from "../../web/src/lib/desktop.ts";
import type { ChatError } from "../../web/src/lib/reviewChat.ts";

// The shell's URL: wengu://app in a packaged build, or the dev server it was started against.
const allowed = (process.argv.find((a) => a.startsWith("--wengu-app-origin=")) ?? "").slice("--wengu-app-origin=".length);
if (window.top === window && allowed && location.origin === allowed) {
  let subscription = 0;
  let chatRequest = 0;
  const chat: NonNullable<WenguDesktop["chat"]> = {
    list: () => ipcRenderer.invoke("wengu:chat-list"),
    async saveApi(config) {
      if (!navigator.userActivation.isActive) return "apiRequest";
      return ipcRenderer.invoke("wengu:chat-configure", "save", config);
    },
    async removeApi(provider) {
      if (!navigator.userActivation.isActive) return "apiRequest";
      return ipcRenderer.invoke("wengu:chat-configure", "remove", provider);
    },
    async ask(agent, prompt, onDelta, revision) {
      if (!navigator.userActivation.isActive || typeof onDelta !== "function") return "failed";
      const id = ++chatRequest;
      let delivered = 0;
      const listener = (_: IpcRendererEvent, key: number, part: string) => {
        if (key !== id || chatRequest !== id) return;
        delivered += part.length;
        onDelta(part);
      };
      ipcRenderer.on("wengu:chat-delta", listener);
      try {
        const result: ChatError | { reply: string } = await ipcRenderer.invoke("wengu:chat-ask", id, agent, prompt, revision);
        if (id !== chatRequest) return "cancelled";
        if (typeof result === "string") return result;
        // An invoke response can arrive before the final queued stream events.
        if (result.reply.length > delivered) onDelta(result.reply.slice(delivered));
        return null;
      } finally {
        ipcRenderer.off("wengu:chat-delta", listener);
      }
    },
    stop: () => ipcRenderer.send("wengu:chat-stop", chatRequest),
  };
  // Keep large exports on Chromium's blob download path. Subscribe before the click,
  // and correlate by blob URL so a cancelled save cannot complete a later attempt.
  const mac: WenguDesktop["mac"] = process.platform === "darwin" ? {
    systemLanguage: process.argv.includes("--wengu-lang=zh") ? "zh" : "en",
    setMenu: state => ipcRenderer.send("wengu:menu", state),
    confirm: (message, action, cancel) => ipcRenderer.invoke("wengu:confirm", message, action, cancel),
    save: (url, name) => new Promise(resolve => {
      if (!url.startsWith(`blob:${allowed}/`) || !/\.(apkg|wgpkg)$/i.test(name)) return resolve("interrupted");
      const finish = (state: "completed" | "cancelled" | "interrupted") => {
        clearTimeout(timer);
        ipcRenderer.off("wengu:download", listener);
        resolve(state);
      };
      const listener = (_: IpcRendererEvent, id: string, state: "started" | "completed" | "cancelled" | "interrupted") => {
        if (url !== id) return;
        if (state === "started") clearTimeout(timer);
        else finish(state);
      };
      const timer = setTimeout(() => finish("interrupted"), 30_000);
      ipcRenderer.on("wengu:download", listener);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
    }),
  } : undefined;
  contextBridge.exposeInMainWorld("wenguDesktop", {
    platform: process.platform,
    chat,
    ...(mac && { mac }),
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
