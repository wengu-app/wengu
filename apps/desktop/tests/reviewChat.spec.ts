import { expect, test } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { launch, SCRATCH, useTestSettings, waitSide } from "./launch.ts";

test("review chat sends only the current side, supports follow-ups and leaves review keys intact", async () => {
  test.skip(process.platform !== "linux", "Uses a local executable fixture on the Linux desktop runner");
  const bin = mkdtempSync(path.join(SCRATCH, "wengu-chat-"));
  const log = path.join(bin, "prompts.jsonl");
  const prompts = (): string[] => existsSync(log)
    ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line))
    : [];
  // Use the actual preload, IPC and child process. No account or external service is needed.
  writeFileSync(path.join(bin, "codex"), `#!/usr/bin/env node
const fs = require("node:fs");
const prompt = fs.readFileSync(0, "utf8");
fs.appendFileSync(__dirname + "/prompts.jsonl", JSON.stringify(prompt) + "\\n");
if (prompt.includes("keep-waiting")) setInterval(() => {}, 1000);
else {
  const text = prompt.includes("follow-up") ? "Second reply" : "First reply\\n\\n~~~python\\nif x < 2:\\n    print(x)\\n~~~";
  console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }));
}
`, { mode: 0o700 });
  const app = await launch({ env: { PATH: `${bin}:${process.env.PATH}` } });
  try {
    const { page } = app;
    await useTestSettings(page);
    await expect(page.getByTestId("welcome")).toBeVisible();
    await page.evaluate(async () => {
      const db = window.__wenguDb!;
      const deckId = await db.createDeck("Practice");
      const noteTypeId = await db.createStockNoteType("basic");
      const front = "<b>FrontMarker</b><span hidden>HiddenMarker</span>";
      await db.addKnowledgePoint({ deckId, noteTypeId, fields: [front, "BackMarker"] });
      location.hash = "#/review";
    });
    await waitSide(page, "question");
    const card = page.frameLocator('[data-testid="card-frame"]').locator("#qa");
    expect(await card.evaluate(() => "wenguDesktop" in window)).toBe(false);
    const chat = page.getByTestId("review-chat");
    const input = page.getByTestId("chat-input");
    const stop = page.getByTestId("chat-stop");
    await expect(chat).not.toBeVisible();
    await page.getByTestId("chat-toggle").click();
    await expect(input).toBeFocused();
    await page.keyboard.type("hint 1234 z");
    await page.keyboard.press("Shift+Enter");
    await expect(input).toHaveValue("hint 1234 z\n");
    expect(prompts()).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(chat).toContainText("First reply");
    await expect(chat.locator(".hljs-keyword")).toHaveText("if");
    await chat.getByRole("button", { name: "Copy code" }).click();
    await expect(chat.getByRole("button", { name: "Copied" })).toBeVisible();
    await input.press("Control+v");
    await expect(input).toHaveValue("if x < 2:\n    print(x)\n");
    await expect(stop).not.toBeVisible();
    await waitSide(page, "question");
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]).toContain("Wengu");
    expect(prompts()[0]).toContain("answer is still hidden");
    expect(prompts()[0]).toContain("FrontMarker");
    expect(prompts()[0]).toContain("hint 1234 z");
    expect(prompts()[0]).not.toMatch(/BackMarker|HiddenMarker|<b>/);

    await page.getByTestId("reveal").click();
    await waitSide(page, "answer");
    await input.fill("follow-up");
    await input.press("Enter");
    await expect(chat).toContainText("Second reply");
    await expect(stop).not.toBeVisible();
    expect(prompts()).toHaveLength(2);
    expect(prompts()[1]).toContain("revealed the answer");
    for (const token of ["BackMarker", "hint 1234 z", "First reply", "follow-up"]) {
      expect(prompts()[1]).toContain(token);
    }
    await input.fill("keep-waiting");
    await input.press("Enter");
    await expect.poll(() => prompts().length).toBe(3);
    await stop.click();
    await expect(stop).not.toBeVisible();
    await input.press("Escape");
    await expect(chat).not.toBeVisible();
    await waitSide(page, "answer");
    await page.keyboard.press("4");
    await expect(page.getByTestId("done")).toBeVisible();
    expect(await page.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog)).toBe(1);
  } finally {
    await app.close();
    rmSync(bin, { recursive: true, force: true });
  }
});
