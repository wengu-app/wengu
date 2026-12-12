// Cloudflare Pages serves the app shell. Only the production domain can reach
// the account service, via a fixed HTTPS relay configured in Pages secrets.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "app.wengu.dev") return Response.redirect("https://app.wengu.dev/", 302);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (!/^\/api\/v1\/(?:auth\/(?:register|login|logout)|head|events|commits(?:\/[1-9]\d*)?|blobs\/[a-f0-9]{64})$/.test(url.pathname)) {
      return new Response(null, { status: 404 });
    }
    if (!env.RELAY_SECRET || !env.RELAY_ORIGIN?.startsWith("https://")) return new Response(null, { status: 503 });
    const headers = new Headers({
      "X-Wengu-Relay": env.RELAY_SECRET,
      "X-Wengu-Client": request.headers.get("CF-Connecting-IP") || "unknown",
    });
    for (const key of ["Origin", "Content-Type", "X-Wengu-Space", "Accept"]) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    const session = request.headers.get("Cookie")?.split(/; */).find(c => c.startsWith("__Host-wengu="));
    if (session) headers.set("Cookie", session);
    const response = await fetch(env.RELAY_ORIGIN + "/_official" + url.pathname, {
      method: request.method, body: request.body, headers, redirect: "manual", cache: "no-store",
    });
    if (response.status >= 300 && response.status < 400) return new Response(null, { status: 502 });
    return response;
  },
};
