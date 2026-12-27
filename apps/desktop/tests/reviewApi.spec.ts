import { test } from "@playwright/test";
import assert from "node:assert/strict";
import type { ChatApi, ChatApiConfig } from "../../web/src/lib/reviewChat.ts";
import { runReviewApi } from "../../web/src/lib/reviewApi.ts";

const realFetch = globalThis.fetch;
const key = "fixture-only";
const prompt = { instructions: "You are the Wengu study assistant.", input: "Explain this card." };
const user = { role: "user", content: prompt.input };
const system = { role: "system", content: prompt.instructions };
const config = (provider: ChatApi): ChatApiConfig => ({ provider, model: "example", key, baseUrl: "https://example.test/api/v1/chat/completions/" });

test.afterEach(() => { globalThis.fetch = realFetch; });

// No account or external network. Split SSE inside a multibyte character and across record delimiters.
function stream(...events: unknown[]) {
  const bytes = Buffer.from(": keepalive\r\n\r\n" + events.map(x => "data: " + JSON.stringify(x) + "\r\n\r\n").join("") + "data: [DONE]\r\n\r\n");
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), { headers: { "Content-Type": "text/event-stream" } });
}

async function ask(provider: ChatApi, response: Response, endpoint: string, headers: Record<string, string>, body: object) {
  const requests: Request[] = [];
  globalThis.fetch = async (url, init) => {
    requests.push(new Request(String(url), init));
    return response;
  };
  const chunks: string[] = [];
  await runReviewApi(config(provider), prompt, new AbortController().signal, text => chunks.push(text));
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.url, endpoint);
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.headers.get("content-type"), "application/json");
  for (const [name, value] of Object.entries(headers)) assert.equal(request.headers.get(name), value);
  assert.deepEqual(await request.json(), body);
  assert.equal(chunks.join(""), "温故");
}

test("review APIs keep system instructions separate, route keys only to the chosen origin and show only answer text", async () => {
  const bearer = { Authorization: "Bearer " + key };
  await ask("openai", stream(
    { type: "response.reasoning_summary_text.delta", delta: "hidden" },
    { type: "response.output_text.delta", delta: "温" },
    { type: "response.output_text.delta", delta: "故" },
    { type: "response.completed", response: { output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "温故" }] }] } },
  ), "https://api.openai.com/v1/responses", bearer, { ...prompt, model: "example", stream: true, store: false });

  await ask("anthropic", stream(
    { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hidden" } },
    { type: "content_block_delta", delta: { type: "text_delta", text: "温故" } },
    { type: "message_stop" },
  ), "https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01" },
  { model: "example", system: prompt.instructions, messages: [user], max_tokens: 4096, stream: true });

  await ask("google", stream(
    { candidates: [{ content: { role: "model", parts: [{ text: "hidden", thought: true }, { text: "温" }, { text: "故" }] } }] },
  ), "https://generativelanguage.googleapis.com/v1beta/models/example:streamGenerateContent?alt=sse", { "x-goog-api-key": key },
  { systemInstruction: { parts: [{ text: prompt.instructions }] }, contents: [{ role: "user", parts: [{ text: prompt.input }] }] });

  const chat = { model: "example", messages: [system, user], stream: true };
  await ask("openrouter", stream(
    { choices: [{ delta: { role: "assistant", reasoning: "hidden" } }] },
    { choices: [{ delta: { content: "温" } }] },
    { choices: [{ delta: { content: "故" } }] },
  ), "https://openrouter.ai/api/v1/chat/completions", bearer, chat);
  await ask("compatible", Response.json({ choices: [{ message: { role: "assistant", content: "温故" } }] }),
    "https://example.test/api/v1/chat/completions", bearer, chat);
});

test("review APIs reject unsafe endpoints, categorize provider errors and cap output without forwarding diagnostics", async () => {
  const signal = new AbortController().signal;
  const answer: string[] = [];
  const run = (options = config("compatible")) => runReviewApi(options, prompt, signal, text => answer.push(text));
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error(key); };
  await assert.rejects(run({ ...config("compatible"), baseUrl: "http://example.test" }), { message: "apiRequest" });
  assert.equal(called, false);
  for (const [status, name] of [[401, "apiAuth"], [402, "apiQuota"], [404, "apiModel"], [429, "apiQuota"], [500, "connection"]] as const) {
    globalThis.fetch = async () => Response.json({ error: { message: key } }, { status });
    await assert.rejects(run(), { message: name });
  }
  globalThis.fetch = async () => stream({ error: { code: "invalid_api_key", message: key } });
  await assert.rejects(run(), { message: "apiAuth" });
  globalThis.fetch = async () => new Response("broken " + key);
  await assert.rejects(run(), { message: "failed" });
  globalThis.fetch = async () => Response.json({ choices: [{ message: { content: "x".repeat(128 * 1024 + 1) } }] });
  await assert.rejects(run(), { message: "limit" });
  assert.deepEqual(answer, []);
});

test("review APIs stop during a streamed reply and accept a Google models/ prefix", async () => {
  const stop = new AbortController();
  let endpoint = "";
  globalThis.fetch = async url => {
    endpoint = String(url);
    return stream(...["first", "second"].map(text => ({ candidates: [{ content: { parts: [{ text }] } }] })));
  };
  const answer: string[] = [];
  await assert.rejects(runReviewApi({ ...config("google"), model: "models/example" }, prompt, stop.signal, text => {
    answer.push(text);
    stop.abort();
  }), { message: "cancelled" });
  assert.match(endpoint, /\/models\/example:streamGenerateContent\?alt=sse$/);
  assert.deepEqual(answer, ["first"]);
});
