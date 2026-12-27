import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

import { launch, useTestSettings, waitSide } from "./launch.ts";

test("review chat uses a saved compatible API without returning its key to the page", async () => {
  test.skip(process.platform !== "linux", "Runs on the Linux desktop runner");
  const key = randomUUID();
  const calls: { route: string; authorized: boolean; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", chunk => { body += chunk; });
    req.on("end", () => {
      calls.push({ route: req.method + " " + req.url, authorized: req.headers.authorization === "Bearer " + key, body });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      for (const content of ["Start with ", "the question."]) {
        res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + "\n\n");
      }
      res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
      res.end("data: [DONE]\n\n");
    });
  });

  const app = await launch();
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("No test port");
    const baseUrl = "http://127.0.0.1:" + addr.port + "/v1";
    const { page } = app;
    await useTestSettings(page);
    await expect(page.getByTestId("welcome")).toBeVisible();
    await page.evaluate(async () => {
      const db = window.__wenguDb!;
      const deckId = await db.createDeck("Practice");
      const noteTypeId = await db.createStockNoteType("basic");
      await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["FrontMarker", "BackMarker"] });
      location.hash = "#/settings";
    });
    const manage = page.getByTestId("chat-api-manage");
    const keyField = page.getByTestId("api-key");
    const list = () => page.evaluate(() => window.wenguDesktop!.chat!.list());
    await manage.click();
    await page.getByTestId("api-provider").click();
    await page.getByRole("option", { name: "OpenAI compatible", exact: true }).click();
    await page.getByTestId("api-base-url").fill(baseUrl);
    await expect(keyField).toHaveAttribute("type", "password");
    await keyField.fill(key);
    await page.getByTestId("api-model").fill("practice-model");
    await page.getByTestId("api-save").click();
    await expect(keyField).toBeHidden();
    const saved = await list();
    expect(saved.apis).toMatchObject([{ provider: "compatible", model: "practice-model", baseUrl }]);
    expect(saved.apis[0]).not.toHaveProperty("key");
    expect(JSON.stringify(saved)).not.toContain(key);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(key);

    await page.evaluate(() => { location.hash = "#/review"; });
    await waitSide(page, "question");
    await page.keyboard.press("c");
    const input = page.getByTestId("chat-input");
    await expect(input).toBeFocused();
    await expect(page.getByTestId("chat-agent")).toHaveAttribute("data-value", "compatible");
    expect(calls).toHaveLength(0);
    await input.fill("Give me a hint");
    await input.press("Enter");
    await expect.poll(async () => ({
      sent: calls.length, error: await page.getByRole("alert").allTextContents(), reply: await page.getByRole("log").innerText(),
    })).toMatchObject({ sent: 1, error: [], reply: expect.stringContaining("Start with the question.") });
    await expect(page.getByTestId("chat-stop")).toBeHidden();
    await waitSide(page, "question");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ route: "POST /v1/chat/completions", authorized: true });
    const { body } = calls[0]!;
    expect(body).not.toContain(key);
    expect(body).not.toContain("BackMarker");
    const request = JSON.parse(body);
    expect(request).toMatchObject({ model: "practice-model", stream: true });
    expect(request.messages[0]).toMatchObject({ role: "system", content: expect.stringContaining("Wengu") });
    expect(request.messages[1]).toMatchObject({ role: "user", content: expect.stringContaining("FrontMarker") });
    expect(request.messages[1].content).toContain("Give me a hint");

    await page.evaluate(() => { location.hash = "#/settings"; });
    await manage.click();
    await expect(keyField).toHaveValue("");
    await expect(page.getByTestId("api-model")).toHaveValue("practice-model");
    await page.getByTestId("api-remove").click();
    await page.getByTestId("api-confirm-remove").click();
    await expect(keyField).toBeHidden();
    await expect.poll(async () => (await list()).apis).toEqual([]);
    expect(calls).toHaveLength(1);
  } finally {
    server.close();
    server.closeAllConnections();
    await app.close();
  }
});
