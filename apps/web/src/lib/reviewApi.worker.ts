import { readBrowserApi } from "./browserApiStore.ts";
import { runReviewApi } from "./reviewApi.ts";
import { chatErrors, type ChatApi, type ChatPrompt } from "./reviewChat.ts";

type Request = { space: string; provider: ChatApi; revision: string; prompt: ChatPrompt };

// Resolve the selected credential in the disposable worker so cancellation also stops pending reads.
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const controller = new AbortController();
  try {
    const config = await readBrowserApi(data.space, data.provider, data.revision);
    await runReviewApi(config, data.prompt, controller.signal, part => self.postMessage({ part }), true);
    self.postMessage({ error: null });
  } catch (error) {
    self.postMessage({ error: chatErrors.find(code => error instanceof Error && error.message === code) ?? "apiStorage" });
  }
};
