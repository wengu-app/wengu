/**
 * Hook for the desktop shell (apps/desktop). Its preload script exposes `window.wenguDesktop` to the app's own page;
 * in a browser it does not exist and nothing here does anything.
 *
 * The shell sends commands from its native menu and from the OS (a `.apkg` opened with the app, dropped on its icon or
 * passed on the command line). The shell reads the file itself (native open dialog) and sends its bytes.
 */
import { useEffect } from "react";

import { syncRequest, watchRevisions, type AccountRequest, type Connection, type SyncRequest } from "./syncTransport.ts";
import type { AgentCall, AgentReply } from "../agent/tools.ts";

export type UpdateState =
  | { phase: "idle" }
  | { phase: "available" | "ready" | "installing"; version: string }
  | { phase: "downloading"; version: string; percent: number }
  | { phase: "error"; version: string; message: string };

/** Answer to a check started from Settings. "busy": a download or restart is already under way; "unavailable": no updater (unpackaged build). */
export type UpdateCheck =
  | { status: "latest" | "busy" | "unavailable" }
  | { status: "available"; version: string }
  | { status: "failed"; message: string };

export type DesktopCommand = { type: "update"; state: UpdateState } | { type: "import"; file?: { name: string; bytes: Uint8Array } } | { type: "export" } | { type: "agent-call"; call: AgentCall };

export interface WenguDesktop {
  readonly platform: string;
  requestVoiceCapture(): Promise<void>;
  readonly account: (input: AccountRequest) => Promise<{ status: number; profile?: { email: string; space: string } }>;
  readonly sync: (request: SyncRequest) => ReturnType<typeof syncRequest>;
  readonly watchRevisions: typeof watchRevisions;
  /** The desktop app's version, e.g. "0.2.1". */
  readonly version?: string;
  readonly update?: (action: "download" | "install") => void;
  readonly checkForUpdates?: () => Promise<UpdateCheck>;
  /** Subscribes to shell commands (and tells the shell the app is ready for them); returns an unsubscribe function. */
  onCommand(cb: (command: DesktopCommand) => void): () => void;
  /** Local agent access (MCP); absent in older shells. */
  readonly agent?: {
    setAccess(on: boolean): void;
    reply(r: AgentReply): void;
  };
}

declare global {
  interface Window {
    wenguDesktop?: WenguDesktop;
  }
}

const shell = typeof window !== "undefined" ? window.wenguDesktop : undefined;
export const host = {
  shell,
  watch(config: Connection, notify: (rev: number | null) => void) {
    if (shell) return shell.watchRevisions(config, notify);
    if (config.server !== location.origin) throw new Error("Same origin required");
    return watchRevisions(config, notify);
  },
  async request(r: SyncRequest) {
    if (shell) return shell.sync(r);
    if (r.server !== location.origin) throw new Error("Same origin required");
    return syncRequest(r);
  },
};

export function useDesktopCommands(onImport: (file?: File) => void, onExport: () => void): void {
  useEffect(() => {
    const desktop = host.shell;
    if (!desktop) return;
    return desktop.onCommand((c) => {
      if (c.type === "import") onImport(c.file ? new File([c.file.bytes as BlobPart], c.file.name) : undefined);
      else if (c.type === "export") onExport();
    });
  }, [onImport, onExport]);
}
