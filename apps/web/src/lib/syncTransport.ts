export const officialOrigin = "https://app.wengu.dev";
export interface AccountRequest {
  action: "login" | "register" | "logout";
  email?: string;
  password?: string;
  space?: string;
}
export type Connection = { server: string } & ({ token: string; space?: never } | { space: string; token?: never });
export type SyncRequest = Connection & {
  path: string;
  method: "GET" | "POST" | "HEAD" | "PUT";
  body?: string | Uint8Array;
};
export function serverOrigin(value: string) {
  const u = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if ((u.protocol !== "https:" && !(loopback && u.protocol === "http:")) ||
      u.username || u.password || u.search || u.hash || u.pathname !== "/") throw new Error("Invalid server URL");
  return u.origin;
}

export async function syncRequest(request: SyncRequest, cookie?: string) {
  const { server, space, method, path, body } = request;
  const blob = /^blobs\/[a-f0-9]{64}$/.test(path);
  const valid = blob ? ["GET", "HEAD", "PUT"].includes(method) :
    method === "GET" ? path === "head" || /^commits\/[1-9]\d*$/.test(path) : method === "POST" && (path === "commits" || path === "blobs/batch");
  if (!valid) throw new Error("Invalid sync request");
  const headers = syncHeaders(request, cookie);
  headers.set("Content-Type", blob ? "application/octet-stream" : "application/json");
  const response = await fetch(serverOrigin(server) + "/api/v1/" + path, {
    method, credentials: space ? "same-origin" : "omit", cache: "no-store", redirect: "error",
    headers,
    body: body as BodyInit | undefined, signal: AbortSignal.timeout(120_000),
  });
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
}

function syncHeaders({ server, space, token }: Connection, cookie?: string) {
  const headers = new Headers();
  if (space && server === officialOrigin && cookie) {
    headers.set("Origin", officialOrigin);
    headers.set("X-Wengu-Space", space);
    headers.set("Cookie", cookie);
  } else if (space && typeof location !== "undefined" && server === location.origin) headers.set("X-Wengu-Space", space);
  else if (!space && token && typeof token === "string") headers.set("Authorization", "Bearer " + token);
  else throw new Error("Invalid sync credentials");
  return headers;
}

// Fetch supports our existing auth headers. Never put a key in an EventSource URL.
// Only accept the server's single-line revision events. null signals a broken stream.
export function watchRevisions(config: Connection, notify: (rev: number | null) => void, cookie?: string) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timeout = setTimeout(abort, 15_000);
  let stopped = false;
  async function read() {
    const headers = syncHeaders(config, cookie);
    headers.set("Accept", "text/event-stream");
    const res = await fetch(serverOrigin(config.server) + "/api/v1/events", {
      headers, signal: controller.signal, cache: "no-store", redirect: "error",
      credentials: config.space ? "same-origin" : "omit",
    });
    if (!res.ok || !res.body || res.headers.get("content-type")?.split(";")[0] !== "text/event-stream") return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (!controller.signal.aborted) {
      const { done, value } = await reader.read();
      if (done || controller.signal.aborted) return;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (event !== ": ping") {
          if (!/^data: \d{1,15}$/.test(event)) return;
          notify(Number(event.slice(6)));
        }
        clearTimeout(timeout);
        timeout = setTimeout(abort, 60_000);
      }
      if (buffer.length > 128) return;
    }
  }
  const close = () => {
    clearTimeout(timeout);
    abort();
    if (!stopped) notify(null);
  };
  void read().then(close, close);
  return () => {
    stopped = true;
    clearTimeout(timeout);
    abort();
  };
}
