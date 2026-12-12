import { afterEach, expect, it, vi } from "vitest";
import { liveSync } from "./liveSync.ts";
import { watchRevisions } from "./syncTransport.ts";

const config = { server: "https://example.invalid", token: "test-only" };
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("sends the key only in the header, handles split and combined events, and detects a stalled connection", async () => {
  vi.useFakeTimers();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const data = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      for (const piece of ["da", "ta: 12\n", "\n: ping\n\ndata: 13\n\n"]) controller.enqueue(new TextEncoder().encode(piece));
    },
  });
  const fetch = vi.fn(async (_url: string, opts: RequestInit) => {
    opts.signal!.addEventListener("abort", () => stream.error(new Error("aborted")));
    return new Response(data, { headers: { "content-type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", fetch);
  const message = vi.fn();
  const close = watchRevisions(config, message);
  await vi.advanceTimersByTimeAsync(1);
  const [url, options] = fetch.mock.calls[0]!;
  expect(url).toBe(config.server + "/api/v1/events");
  expect(new Headers(options.headers).get("Authorization")).toBe("Bearer " + config.token);
  expect(message.mock.calls).toEqual([[12], [13]]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(message.mock.calls).toEqual([[12], [13], [null]]);
  close();
});

it("polls on failure, backs off, and closes the socket while hidden", () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  const stop = vi.fn();
  const watch = vi.fn<typeof watchRevisions>(() => stop);
  const run = vi.fn();
  let failed = false;
  const dispose = liveSync(config, watch, run, () => failed);
  watch.mock.calls[0]![1](5);
  run.mockClear();
  vi.advanceTimersByTime(280_000);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20_000);
  expect(run).toHaveBeenCalledOnce();
  failed = true;
  vi.advanceTimersByTime(20_000);
  expect(run).toHaveBeenCalledTimes(2);
  failed = false;
  watch.mock.calls[0]![1](null);
  expect(stop).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(20_000);
  expect(watch).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenCalledTimes(3);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(stop).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(300_000);
  expect(run).toHaveBeenCalledTimes(3);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(watch).toHaveBeenCalledTimes(3);
  expect(run).toHaveBeenCalledTimes(4);
  dispose();
  expect(vi.getTimerCount()).toBe(0);
});
