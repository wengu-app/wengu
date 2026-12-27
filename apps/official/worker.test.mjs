import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./_worker.js";

test("the Pages relay separates OAuth, MCP, and sync credentials", async t => {
  const env = { RELAY_SECRET: "test-relay", RELAY_ORIGIN: "https://relay.example" };
  let target, headers, response;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    target = url;
    headers = init.headers;
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    return response ?? new Response(null, { status: 204 });
  });
  const send = (path, method = "GET") => worker.fetch(new Request("https://app.wengu.dev" + path, {
    method, headers: {
      Cookie: "__Host-wengu=session; ignored=x; __Host-wengu-consent=form",
      "MCP-Protocol-Version": "2025-11-25", Authorization: "Bearer delegated",
      "X-Wengu-Space": "library", "X-Wengu-Relay": "ignored",
    },
  }), env);
  for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource/mcp"]) {
    assert.equal((await send(path)).status, 204);
    assert.equal(target, env.RELAY_ORIGIN + "/_official/api/agent" + path);
    assert.equal(headers.has("Cookie"), false);
  }
  await send("/mcp", "POST");
  assert.equal(headers.get("X-Wengu-Relay"), env.RELAY_SECRET);
  assert.equal(headers.get("Authorization"), "Bearer delegated");
  assert.equal(headers.get("MCP-Protocol-Version"), "2025-11-25");
  assert.equal(headers.has("Cookie"), false);
  assert.equal(headers.has("X-Wengu-Space"), false);
  assert.equal((await send("/api/v1/blobs/batch", "POST")).status, 204);
  assert.equal(target, env.RELAY_ORIGIN + "/_official/api/v1/blobs/batch");
  assert.equal(headers.get("Cookie"), "__Host-wengu=session");
  assert.equal(headers.get("X-Wengu-Space"), "library");
  assert.equal((await send("/api/v1/blobs/batches", "POST")).status, 404);
  await send("/api/v1/head");
  assert.equal(target, env.RELAY_ORIGIN + "/_official/api/v1/head");
  assert.equal(headers.get("Cookie"), "__Host-wengu=session");
  assert.equal(headers.get("X-Wengu-Space"), "library");
  assert.equal(headers.has("Authorization"), false);
  const path = "/oauth/authorize?state=a%2Bb&client_id=abc";
  await send(path);
  assert.equal(target, env.RELAY_ORIGIN + "/_official/api/agent" + path);
  assert.equal(headers.get("Cookie"), "__Host-wengu=session; __Host-wengu-consent=form");
  assert.equal(headers.has("Authorization"), false);
  response = Response.redirect("https://client.example/done", 303);
  assert.equal((await send(path, "POST")).status, 303);
  assert.equal((await send("/oauth/token", "POST")).status, 502);
  assert.equal(headers.has("Cookie"), false);
  assert.equal((await send("/mcp", "POST")).status, 502);
  assert.equal((await send("/oauth/unlisted")).status, 404);
  assert.equal((await send("/oauth/token")).status, 405);
});
