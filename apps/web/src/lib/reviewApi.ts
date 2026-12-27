import { normalizeApiBaseUrl, type ChatApiConfig, type ChatPrompt } from "./reviewChat.ts";

const maxWireBytes = 4 * 1024 * 1024;
const maxReply = 128 * 1024;

// Only fixed error categories may cross IPC. Provider errors often echo keys and prompt fragments.
class ApiError extends Error {
  constructor(category: "apiAuth" | "apiModel" | "apiQuota" | "apiRequest" | "connection" | "limit" | "failed") {
    super(category);
  }
}

function apiError(status: number, detail = "") {
  if (status === 401 || status === 403 || /invalid.api.key|api.key.invalid|authentication_error|unauthenticated/i.test(detail)) return new ApiError("apiAuth");
  if (status === 402 || status === 429 || /rate.limit|quota|resource.exhausted|insufficient.credits/i.test(detail)) return new ApiError("apiQuota");
  if (status === 404 || /model.not.found|invalid.model|model.*does not exist/i.test(detail)) return new ApiError("apiModel");
  return new ApiError(status >= 500 ? "connection" : "apiRequest");
}

function request({ provider, model, key, baseUrl }: ChatApiConfig, { instructions, input }: ChatPrompt) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "text/event-stream, application/json" };
  const user = { role: "user", content: input };
  switch (provider) {
    case "openai":
      headers.Authorization = "Bearer " + key;
      return { url: "https://api.openai.com/v1/responses", headers,
        body: { model, instructions, input, stream: true, store: false } };
    case "anthropic":
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      return { url: "https://api.anthropic.com/v1/messages", headers,
        body: { model, system: instructions, messages: [user], max_tokens: 4096, stream: true } };
    case "google": {
      headers["x-goog-api-key"] = key;
      const id = encodeURIComponent(model.replace(/^models\//, ""));
      return { url: "https://generativelanguage.googleapis.com/v1beta/models/" + id + ":streamGenerateContent?alt=sse", headers,
        body: { systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: input }] }] } };
    }
    case "openrouter":
    case "compatible": {
      const base = provider === "openrouter" ? "https://openrouter.ai/api/v1" : normalizeApiBaseUrl(baseUrl ?? "");
      if (!base) throw new ApiError("apiRequest");
      headers.Authorization = "Bearer " + key;
      return { url: base + "/chat/completions", headers,
        body: { model, messages: [{ role: "system", content: instructions }, user], stream: true } };
    }
  }
}

// Some compatible endpoints ignore stream=true and return one JSON payload instead.
// Decode UTF-8 across reads, and split SSE records only on a blank line, never on a chunk boundary.
async function* packets(response: Response) {
  if (!response.body) throw apiError(response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let streaming = response.headers.get("content-type")?.includes("text/event-stream");
  let bytes = 0;
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      bytes += value?.byteLength ?? 0;
      if (!response.ok && bytes > 32 * 1024) throw apiError(response.status);
      if (bytes > maxWireBytes) throw new ApiError("limit");
      buffer += decoder.decode(value, { stream: !done });
      if (response.ok) {
        streaming ||= /^(?:data:|event:|:)/.test(buffer);
        if (streaming) {
          const records = buffer.split(/\r?\n\r?\n/);
          buffer = done ? "" : records.pop()!;
          for (const record of records) {
            const data = record.split(/\r?\n/).filter(line => line.startsWith("data:"))
              .map(line => line.slice(5).trimStart()).join("\n").trim();
            if (!data) continue;
            if (data === "[DONE]") return;
            yield JSON.parse(data);
          }
        }
      }
      if (done) break;
    }
    if (!response.ok) throw apiError(response.status, buffer);
    if (!streaming) yield JSON.parse(buffer);
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export async function runReviewApi(config: ChatApiConfig, prompt: ChatPrompt, signal: AbortSignal, onDelta: (text: string) => void, browser = false): Promise<void> {
  const timeout = AbortSignal.timeout(120_000);
  const stop = AbortSignal.any([signal, timeout]);
  let length = 0;
  let hasText = false;
  function emit(text: unknown) {
    stop.throwIfAborted();
    if (typeof text !== "string" || !text) return;
    length += text.length;
    if (length > maxReply) throw new ApiError("limit");
    if (text.trim()) hasText = true;
    onDelta(text);
  }

  try {
    stop.throwIfAborted();
    const { url, headers, body } = request(config, prompt);
    if (browser && config.provider === "anthropic") headers["anthropic-dangerous-direct-browser-access"] = "true";
    const response = await fetch(url, {
      method: "POST", headers, body: JSON.stringify(body), signal: stop, redirect: "error",
      credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
    });
    for await (const event of packets(response)) {
      stop.throwIfAborted();
      if (!event || typeof event !== "object") throw new ApiError("failed");
      if (event.error || event.type === "error" || event.type === "response.failed") {
        const error = event.error ?? event.response?.error ?? event;
        throw apiError(Number(error.code), JSON.stringify(error).slice(0, 4096));
      }
      switch (config.provider) {
        case "openai":
          if (event.type === "response.output_text.delta") emit(event.delta);
          if (event.type === "response.incomplete") throw new ApiError("limit");
          if (!length) {
            for (const message of event.output ?? event.response?.output ?? []) {
              if (message.type !== "message" || message.role !== "assistant") continue;
              for (const part of message.content ?? []) if (part.type === "output_text") emit(part.text);
            }
          }
          break;
        case "anthropic":
          if (event.type === "content_block_delta" && event.delta?.type === "text_delta") emit(event.delta.text);
          if (event.role === "assistant") {
            for (const part of event.content ?? []) if (part.type === "text") emit(part.text);
          }
          break;
        case "google": {
          const content = event.candidates?.[0]?.content;
          if (content?.role && content.role !== "model") break;
          for (const part of content?.parts ?? []) if (!part.thought) emit(part.text);
          break;
        }
        case "openrouter":
        case "compatible": {
          const choice = event.choices?.[0];
          if (choice?.finish_reason === "error") throw new ApiError("failed");
          const message = choice?.delta ?? choice?.message;
          if (!message?.role || message.role === "assistant") emit(message?.content);
          break;
        }
      }
      if (event.type === "response.completed" || event.type === "message_stop") break;
    }
    stop.throwIfAborted();
    if (!hasText) throw new ApiError("failed");
  } catch (error) {
    if (signal.aborted) throw new Error("cancelled");
    if (timeout.aborted) throw new Error("timeout");
    if (error instanceof ApiError) throw error;
    throw new Error(error instanceof TypeError ? "connection" : "failed");
  }
}
