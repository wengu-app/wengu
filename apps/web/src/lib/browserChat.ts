import { profile } from "./account.ts";
import { listBrowserApis, removeBrowserApi, saveBrowserApi } from "./browserApiStore.ts";
import { host } from "./desktop.ts";
import {
  isChatApi, maxPrompt, type ChatConfigError, type ChatError, type ReviewChatBridge,
} from "./reviewChat.ts";

const space = profile?.space ?? "local";
let stop: (() => void) | undefined;

const browserChat: ReviewChatBridge = {
  async list() {
    return { agents: [], apis: await listBrowserApis(space) };
  },
  async saveApi(input) {
    try {
      await saveBrowserApi(space, input);
      return null;
    } catch (error) {
      const errors: ChatConfigError[] = ["apiKey", "apiModel", "apiUrl", "apiRequest"];
      return errors.find(code => error instanceof Error && error.message === code) ?? "apiStorage";
    }
  },
  async removeApi(provider) {
    try {
      await removeBrowserApi(space, provider);
      return null;
    } catch { return "apiStorage"; }
  },
  async ask(provider, prompt, onDelta, revision) {
    if (!isChatApi(provider)) return "unavailable";
    if (!revision) return "apiChanged";
    if (prompt.instructions.length + prompt.input.length > maxPrompt) return "limit";
    stop?.();
    return new Promise<ChatError | null>(resolve => {
      const worker = new Worker(new URL("./reviewApi.worker.ts", import.meta.url), { type: "module" });
      const cancel = () => finish("cancelled");
      const timer = setTimeout(() => finish("timeout"), 125_000);
      stop = cancel;
      function finish(error: ChatError | null) {
        clearTimeout(timer);
        if (stop === cancel) stop = undefined;
        worker.terminate();
        resolve(error);
      }
      worker.onmessage = ({ data }) => {
        if (typeof data.part === "string") onDelta(data.part);
        else finish(data.error);
      };
      worker.onerror = () => finish("connection");
      worker.postMessage({ space, provider, revision, prompt });
    });
  },
  stop() { stop?.(); },
};

export const reviewChatBridge = host.shell ? host.shell.chat : browserChat;
