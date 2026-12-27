import { randomUUID } from "node:crypto";
import { expect, test, type Request } from "@playwright/test";

import { openApp, pick, waitSide } from "./helpers.ts";

test("web review keeps the key across reload and tab closure, sends only the question and honors deletion", async ({ page, context }) => {
  const key = randomUUID();
  const calls: Request[] = [];
  // Intercept the dedicated worker's request without replacing the app's chat bridge.
  await context.route("https://**/*", async route => {
    const req = route.request();
    if (req.url() !== "https://api.anthropic.com/v1/messages") return route.abort();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access",
    };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    calls.push(req);
    const events = [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Start " } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "with a small example." } },
      { type: "message_stop" },
    ];
    await route.fulfill({
      headers, contentType: "text/event-stream",
      body: events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""),
    });
  });

  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  expect(await page.evaluate(() => "wenguDesktop" in window)).toBe(false);
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Practice");
    const noteTypeId = await db.createStockNoteType("basic");
    await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["QuestionMarker", "HiddenAnswerMarker"] });
    location.hash = "#/settings";
  });
  await page.getByTestId("chat-api-manage").click();
  await pick(page.getByTestId("api-provider"), "Anthropic");
  await expect(page.getByTestId("api-key")).toHaveAccessibleDescription(/only in this browser.*never uploaded to Wengu.*directly to the provider/);
  await page.getByTestId("api-key").fill(key);
  await page.getByTestId("api-model").fill("practice-model");
  await page.getByTestId("api-save").click();
  await expect(page.getByTestId("chat-default")).toContainText("practice-model");
  const storage = () => page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(await storage()).not.toContain(key);
  const stored = await page.evaluate(async () => {
    const open = indexedDB.open("wengu.review-api.local");
    return new Promise<{ encrypted: boolean; extractable: boolean; raw: string }>((resolve, reject) => {
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const get = db.transaction("apis").objectStore("apis").get("anthropic");
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          const record = get.result;
          resolve({ encrypted: record?.ciphertext instanceof ArrayBuffer, extractable: record?.wrappingKey?.extractable, raw: JSON.stringify(record) });
        };
        db.close();
      };
    });
  });
  expect(stored.encrypted).toBe(true);
  expect(stored.extractable).toBe(false);
  expect(stored.raw).not.toContain(key);

  await page.evaluate(() => { location.hash = "#/review"; });
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await expect(input).toBeFocused();
  await expect(page.getByTestId("chat-agent")).toHaveAttribute("data-value", "anthropic");
  expect(calls).toHaveLength(0);
  await input.fill("Give me a hint");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("Start with a small example.");
  await expect(page.getByTestId("chat-stop")).toBeHidden();
  await waitSide(page, "question");

  expect(calls).toHaveLength(1);
  const request = calls[0]!;
  expect(request.method()).toBe("POST");
  expect(request.url()).toBe("https://api.anthropic.com/v1/messages");
  const headers = await request.allHeaders();
  expect(headers["x-api-key"]).toBe(key);
  expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
  expect(Object.keys(headers).filter(name => /^(cookie$|authorization$|x-wengu-)/.test(name))).toEqual([]);
  expect(request.postData()).not.toContain(key);
  expect(request.postData()).not.toContain("HiddenAnswerMarker");
  const body = request.postDataJSON();
  expect(body).toMatchObject({ model: "practice-model", stream: true, system: expect.stringContaining("Wengu") });
  expect(body.messages).toMatchObject([{ role: "user", content: expect.stringContaining("QuestionMarker") }]);
  expect(body.messages[0].content).toContain("Give me a hint");
  expect(await storage()).not.toContain(key);

  await page.goto("./#/settings");
  await page.reload();
  await expect(page.getByTestId("chat-default")).toContainText("practice-model");
  await page.getByTestId("chat-api-manage").click();
  await expect(page.getByTestId("api-key")).toHaveValue("");
  await expect(page.getByTestId("api-model")).toHaveValue("practice-model");
  await page.getByTestId("api-model").fill("updated-model");
  await page.getByTestId("api-save").click();
  await expect(page.getByTestId("chat-default")).toContainText("updated-model");
  expect(await storage()).not.toContain(key);

  await page.close();
  const next = await context.newPage();
  await next.goto("./#/review");
  await waitSide(next, "question");
  await next.keyboard.press("c");
  await expect(next.getByTestId("chat-agent")).toContainText("updated-model");
  expect(calls).toHaveLength(1);
  const reopenedInput = next.getByTestId("chat-input");
  await reopenedInput.fill("Another hint");
  await reopenedInput.press("Enter");
  await expect(next.getByRole("log")).toContainText("Start with a small example.");
  expect(calls).toHaveLength(2);
  const reopened = calls[1]!;
  expect((await reopened.allHeaders())["x-api-key"]).toBe(key);
  expect(reopened.postDataJSON().model).toBe("updated-model");
  expect(reopened.postData()).not.toContain("HiddenAnswerMarker");
  expect(reopened.postData()).not.toContain("Give me a hint");
  expect(await next.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(key);

  await next.goto("./#/settings");
  const manage = next.getByTestId("chat-api-manage");
  await manage.click();
  await next.getByTestId("api-remove").click();
  await next.getByTestId("api-confirm-remove").click();
  await expect(next.getByTestId("api-confirm-remove")).toBeHidden();
  await next.reload();
  await expect(manage).toBeEnabled();
  await expect(next.getByTestId("chat-default")).toHaveCount(0);
  await manage.click();
  await pick(next.getByTestId("api-provider"), "Anthropic");
  await expect(next.getByTestId("api-key")).toHaveValue("");
  await expect(next.getByTestId("api-remove")).toHaveCount(0);
  await next.getByTestId("api-save").click();
  await expect(next.getByRole("alert")).toContainText("API key");
  expect(calls).toHaveLength(2);
});

test("web review applies a streamed API edit to the question without sending or changing the answer", async ({ page, context }) => {
  const calls: Request[] = [];
  await context.route("https://**/*", async route => {
    const req = route.request();
    if (req.url() !== "https://example.test/v1/chat/completions") return route.abort();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    calls.push(req);
    const chunks = ["```wengu-fr", "ont\nWhat is 1 < 2?\n```"];
    const body = chunks.map(content => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n").join("");
    await route.fulfill({ headers, contentType: "text/event-stream", body: body + "data: [DONE]\n\n" });
  });
  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Practice");
    const noteTypeId = await db.createStockNoteType("basic");
    await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["Compare 1 and 2", "HiddenAnswerMarker"] });
    location.hash = "#/settings";
  });
  await page.getByTestId("chat-api-manage").click();
  await pick(page.getByTestId("api-provider"), "OpenAI compatible");
  await page.getByTestId("api-base-url").fill("https://example.test/v1");
  await page.getByTestId("api-key").fill(randomUUID());
  await page.getByTestId("api-model").fill("practice-model");
  await page.getByTestId("api-save").click();
  await expect(page.getByTestId("chat-default")).toContainText("practice-model");
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("Rewrite the question");
  await input.press("Enter");
  await page.getByTestId("chat-edit-apply").click();
  await expect(page.getByTestId("chat-edit-applied")).toBeVisible();
  await waitSide(page, "question");
  await input.fill("Explain that");
  await input.press("Enter");
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[1]!.postData()).toContain("What is 1 < 2?");
  for (const req of calls) expect(req.postData()).not.toMatch(/HiddenAnswerMarker|wengu-back/);
  expect(await page.evaluate(async () => (await window.__wenguDb!.study(null)).card!.knowledgePoint.fields))
    .toEqual(["What is 1 &lt; 2?", "HiddenAnswerMarker"]);
});

test("a saved compatible key cannot be reused at another endpoint after reload", async ({ page, context }) => {
  await context.route("https://**/*", route => route.abort());
  await openApp(page);
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.goto("./#/settings");
  const manage = page.getByTestId("chat-api-manage");
  const base = page.getByTestId("api-base-url");
  const key = page.getByTestId("api-key");
  const save = page.getByTestId("api-save");
  await manage.click();
  await pick(page.getByTestId("api-provider"), "OpenAI compatible");
  await base.fill("https://example.test/v1");
  await key.fill(randomUUID());
  await page.getByTestId("api-model").fill("compatible-model");
  await save.click();
  await expect(page.getByTestId("chat-default")).toContainText("compatible-model");
  await page.reload();
  await manage.click();
  await expect(base).toHaveValue("https://example.test/v1");
  await expect(key).toHaveValue("");
  await base.fill("https://other.test/v1");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("API key");
});
