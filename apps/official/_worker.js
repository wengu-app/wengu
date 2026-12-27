// Only the production domain may use this fixed relay. Keep sync cookies,
// browser consent and delegated MCP bearer tokens on separate routes.
const syncPath = /^\/api\/v1\/(?:auth\/(?:register|login|logout)|head|events|commits(?:\/[1-9]\d*)?|blobs\/(?:batch|[a-f0-9]{64}))$/;
const delegated = new Map([
  ["/mcp", ["POST", "GET", "DELETE"]],
  ["/oauth/authorize", ["GET", "POST"]],
  ["/oauth/connections", ["GET", "POST"]],
  ["/oauth/token", ["POST"]],
  ["/oauth/revoke", ["POST"]],
  ["/.well-known/oauth-protected-resource", ["GET"]],
  ["/.well-known/oauth-protected-resource/mcp", ["GET"]],
  ["/.well-known/oauth-authorization-server", ["GET"]],
]);
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "app.wengu.dev") return Response.redirect("https://app.wengu.dev/", 302);
    const path = url.pathname;
    const methods = delegated.get(path);
    const sync = syncPath.test(path);
    if (!methods && !sync) {
      if (/^\/(api|oauth|mcp|\.well-known)\//.test(path)) return new Response(null, { status: 404 });
      return env.ASSETS.fetch(request);
    }
    if (methods && !methods.includes(request.method)) return new Response(null, { status: 405 });
    if (!env.RELAY_SECRET || !env.RELAY_ORIGIN?.startsWith("https://")) return new Response(null, { status: 503 });
    const headers = new Headers({
      "X-Wengu-Relay": env.RELAY_SECRET,
      "X-Wengu-Client": request.headers.get("CF-Connecting-IP") || "unknown",
    });
    const consent = path === "/oauth/authorize" || path === "/oauth/connections";
    const forward = ["Origin", "Content-Type", "Accept"];
    if (sync) forward.push("X-Wengu-Space");
    if (path === "/mcp") forward.push("Authorization", "MCP-Protocol-Version", "Mcp-Method", "Mcp-Name");
    for (const key of forward) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (sync || consent) {
      const cookies = request.headers.get("Cookie")?.split(/; */).filter(c =>
        c.startsWith("__Host-wengu=") || (consent && c.startsWith("__Host-wengu-consent=")));
      if (cookies?.length) headers.set("Cookie", cookies.join("; "));
    }
    // Keep the tunnel's existing /_official/api/ boundary. The account server
    // strips the internal prefix before generating public OAuth URLs.
    const relayPath = sync ? path : "/api/agent" + path;
    const response = await fetch(env.RELAY_ORIGIN + "/_official" + relayPath + (consent ? url.search : ""), {
      method: request.method, body: request.body, headers, redirect: "manual", cache: "no-store",
    });
    if (response.status >= 300 && response.status < 400) {
      // The authorization server checks the exact registered callback before redirecting.
      if (path !== "/oauth/authorize" || request.method !== "POST" || response.status !== 303 ||
          !response.headers.get("Location")?.startsWith("https://")) return new Response(null, { status: 502 });
    }
    return response;
  },
};
