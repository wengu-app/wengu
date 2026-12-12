import type { Connection, watchRevisions } from "./syncTransport.ts";

/** One visible tab, one subscription. Backgrounded devices catch up via the normal sync on return. */
export function liveSync(
  config: Connection,
  watch: typeof watchRevisions,
  run: (rev?: number) => void,
  needsRetry: () => boolean,
) {
  let stop: (() => void) | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let backoff = 1_000;
  let connected = false;
  let nextCheck = 0;

  function pause() {
    clearTimeout(retry);
    retry = undefined;
    stop?.();
    stop = undefined;
    connected = false;
  }
  function connect() {
    if (document.hidden || !navigator.onLine || stop || retry) return;
    stop = watch(config, (rev) => {
      if (rev === null) {
        pause();
        retry = setTimeout(() => {
          retry = undefined;
          connect();
        }, backoff * (1 + Math.random() * 0.5));
        backoff = Math.min(60_000, backoff * 2);
        return;
      }
      if (!connected) nextCheck = Date.now() + 300_000;
      connected = true;
      backoff = 1_000;
      run(rev);
    });
  }
  function resume() {
    if (document.hidden) return;
    connect();
    run();
  }
  function visibility() {
    if (document.hidden) pause();
    else resume();
  }
  function online() {
    pause();
    backoff = 1_000;
    resume();
  }

  resume();
  const tick = setInterval(() => {
    if (!connected || needsRetry() || Date.now() >= nextCheck) {
      nextCheck = Date.now() + 300_000;
      resume();
    }
  }, 20_000);
  window.addEventListener("offline", pause);
  window.addEventListener("online", online);
  window.addEventListener("focus", resume);
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", visibility);
  return () => {
    pause();
    clearInterval(tick);
    window.removeEventListener("offline", pause);
    window.removeEventListener("online", online);
    window.removeEventListener("focus", resume);
    window.removeEventListener("pagehide", pause);
    window.removeEventListener("pageshow", resume);
    document.removeEventListener("visibilitychange", visibility);
  };
}
