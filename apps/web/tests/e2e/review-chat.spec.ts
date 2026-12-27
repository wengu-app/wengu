import { test, expect, type Page } from "@playwright/test";
import { cardFrame, openApp, pick, waitSide } from "./helpers.ts";
import type { ChatAgent, ChatApiStatus, ChatError, ChatProvider } from "../../src/lib/reviewChat.ts";

declare global {
  interface Window {
    requests: { agent: ChatProvider; prompt: string; revision?: string }[];
    installed: ChatAgent[];
    stops: number;
  }
}

async function fixture(page: Page, installed: ChatAgent[] = ["codex", "agy"]) {
  await page.addInitScript(ids => {
    if (window.top !== window) return;
    window.requests = [];
    window.stops = 0;
    window.installed = ids;
    let apis: ChatApiStatus[] = [];
    let version = 0;
    let cancel: (() => void) | undefined;
    const unused = () => { throw new Error("unexpected desktop call"); };
    window.wenguDesktop = {
      platform: "linux", onCommand: () => () => {}, account: unused, sync: unused, watchRevisions: unused, requestVoiceCapture: unused,
      chat: {
        list: async () => ({ agents: [...window.installed], apis }),
        async saveApi({ provider, model, key, baseUrl }) {
          if (!key && !apis.some(x => x.provider === provider && x.baseUrl === baseUrl)) return "apiKey";
          apis = [...apis.filter(x => x.provider !== provider), { provider, model, baseUrl, revision: String(++version), sessionOnly: true }];
          return null;
        },
        async removeApi(provider) {
          apis = apis.filter(item => item.provider !== provider);
          return null;
        },
        async ask(agent, { instructions, input }, delta, revision) {
          const prompt = instructions + "\n" + input;
          window.requests.push({ agent, prompt, revision });
          if (prompt.endsWith("fail")) return "connection";
          if (prompt.endsWith("wait")) return new Promise<ChatError>(resolve => { cancel = () => resolve("cancelled"); });
          if (prompt.endsWith("rewrite question") || prompt.endsWith("rewrite answer")) {
            const front = prompt.endsWith("rewrite question");
            delta("Suggested change:\n\n```wengu-" + (front ? "front" : "back") + "\n");
            delta((front ? "Revised question" : "Revised answer") + "\n```");
            return null;
          }
          if (prompt.endsWith("long reply")) {
            delta("Start here\n" + "Next step\n".repeat(100));
            return null;
          }
          if (prompt.endsWith("code samples")) {
            delta("```python\ndef small(x):\n    ret");
            await new Promise<void>(resolve => window.addEventListener("finish-code", () => resolve(), { once: true }));
            delta("urn x < 2 and x > 0\n```\n\n");
            const samples = {
              cpp: "int x = 1;", java: "class Example {}", js: "const n = 1;", ts: "let n: number = 2;",
              sql: "SELECT 1;", go: "package main", rust: "fn main() {}", bash: 'echo "$HOME"',
              json: '{"ok": true}', css: "p { color: red; }", html: '<img src=x onerror="bad()">',
              unknown: "<script>bad()</script>", "": "const n = 1;", math: "x^2",
            };
            delta(Object.entries(samples).map(([lang, code]) => "```" + lang + "\n" + code + "\n```").join("\n\n"));
            return null;
          }
          if (prompt.endsWith("extended syntax")) {
            delta([
              "## Steps", "> [Reference](https://example.org) and [unsafe](javascript:alert(1))",
              "- [x] ~~Done~~", "\\(" + "x+".repeat(48) + "1\\)", "$$\\frac{1}{2}$$",
              "Invalid: $\\notARealCommand{x}$", "$\\href{javascript:alert(1)}{link}$",
              "| A | B | C | D | E | F |\n|---|---|---|---|---|---|\n|1|2|3|4|5|6|",
            ].join("\n\n"));
            return null;
          }
          if (prompt.endsWith("markdown reply")) {
            // Split the table delimiter, inline math and display math across separate frames.
            for (const part of [
              "| 因素 | 含义 | 问题 |\n|---|--",
              "-|---|\n| 起点数 | 独立启动回溯的次数 | 有多少个初始状态？ |\n",
              "| 递归深度 | 从根节点到叶子节点最多走的步数 | 最多连续做多少次选择？ |\n\n",
              "- 起点数 $m \\tim",
              "es n$\n- 分支数 4\n\n1. 选起点\n2. 搜索\n\n\\[\nO(mn \\times 4^{L-",
              "1})\n\\]\n\n`$x$`\n\n```text\n\\[x^2\\]\n```\n\n",
              '<img src="https://chat-image.invalid/raw" onerror="document.body.dataset.injected=1">\n\n',
              "![diagram](https://chat-image.invalid/markdown)",
            ]) {
              delta(part);
              await new Promise(resolve => requestAnimationFrame(resolve));
            }
            return null;
          }
          delta("Reply from " + agent + " ");
          delta("<img src=x onerror=alert(1)> `example` **Use `start = i`**");
          return null;
        },
        stop() { window.stops++; cancel?.(); },
      },
    };
  }, installed);
  await openApp(page, { settings: { whyOpen: true } });
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Example");
    const noteTypeId = await db.createStockNoteType("basic");
    for (const front of ["First card", "Second card"]) await db.addKnowledgePoint({ deckId, noteTypeId, fields: [front, "Back"] });
  });
}

test("review chat: opening the panel loads all renderers once and caches them for offline reuse", async ({ page, context }) => {
  const assets = /\/assets\/(ChatMarkdown|chatHighlight|katex)-/;
  const requests: string[] = [];
  context.on("request", request => {
    if (assets.test(request.url())) requests.push(request.url());
  });
  const cached = async () => {
    const paths = await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys()).find(key => key.startsWith("wengu:"))!);
      return (await cache.keys()).map(request => new URL(request.url).pathname);
    });
    return paths.filter(path => assets.test(path)).map(path => path.replace(/.*\/(\w+)-[^.]+/, "$1")).sort();
  };
  await fixture(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.goto("./#/review");
  await waitSide(page, "question");
  expect(requests).toEqual([]);
  expect(await cached()).toEqual([]);

  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await expect(input).toBeFocused();
  const renderers = ["ChatMarkdown.css", "ChatMarkdown.js", "chatHighlight.js", "katex.js"];
  await expect.poll(cached).toEqual(renderers);
  expect(await page.evaluate(() => window.requests)).toEqual([]);
  const count = requests.length;
  await input.press("Escape");
  await expect(input).toBeHidden();
  await page.getByTestId("chat-toggle").click();
  await expect(input).toBeFocused();

  async function ask(message: string) {
    await input.fill(message);
    await input.press("Enter");
  }
  await ask("plain");
  await expect(page.locator(".chat-reply strong")).toBeVisible();
  expect(requests).toHaveLength(count);

  await context.setOffline(true);
  await page.reload();
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await ask("code samples");
  await expect(page.locator(".hljs-keyword").first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("finish-code")));
  await expect(page.locator("math msup")).toBeVisible();
});

test("review chat: preferences, context limit, provider isolation and keyboard handling", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/settings");
  await pick(page.getByTestId("chat-default"), "Antigravity");
  await page.getByRole("spinbutton", { name: "Card text limit" }).fill("5");
  await page.getByRole("textbox", { name: "Custom instructions" }).fill("use small examples");
  await page.getByTestId("chat-settings").getByRole("radio").last().click();
  await page.reload();
  await expect(page.getByTestId("chat-default")).toHaveText("Antigravity");
  await page.goto("./#/review");
  await waitSide(page, "question");
  await expect(page.getByTestId("review-chat")).toHaveCount(0);
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await expect(input).toBeFocused();
  await input.fill("first request");
  await input.press("Enter");
  await expect(input).toHaveValue("first request\n");
  await input.evaluate(el => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, isComposing: true, bubbles: true })));
  expect(await page.evaluate(() => window.requests)).toEqual([]);
  await input.press("Control+Enter");
  await expect(page.getByRole("log")).toContainText("Reply from agy");
  await expect(page.getByRole("log").locator("img")).toHaveCount(0);
  await expect(page.getByRole("log").locator("code")).toHaveText(["example", "start = i"]);
  await expect(page.getByRole("log").locator("strong")).toHaveText("Use start = i");
  const call = await page.evaluate(() => window.requests[0]!);
  expect(call.agent).toBe("agy");
  expect(call.prompt).toContain("use small examples");
  expect(call.prompt).toContain("First");
  expect(call.prompt).not.toMatch(/First card|Back/);
  await input.press("Escape");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await expect(page.getByRole("log")).toContainText("first request");
  await pick(page.getByTestId("chat-agent"), "Codex");
  await expect(page.getByRole("log")).toBeEmpty();
  await page.getByTitle("Remove card text").click();
  await input.fill("standalone");
  await page.getByTestId("chat-send").click();
  await expect(page.getByRole("log")).toContainText("Reply from codex");
  expect(await page.evaluate(() => window.requests[1]!.prompt)).not.toMatch(/first request|First|Reply from agy/);
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByRole("log")).toBeEmpty();
  await page.getByRole("button", { name: "Review chat" }).click();
  await expect(page.getByTestId("chat-default")).toHaveText("Antigravity");
  await page.getByRole("spinbutton", { name: "Card text limit" }).fill("0");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(input).toBeFocused();
  await expect(page.getByTestId("chat-agent")).toHaveText("Codex");
  await input.fill("no context");
  await input.press("Control+Enter");
  await expect(page.getByRole("log")).toContainText("Reply from codex");
  expect(await page.evaluate(() => window.requests[2]!.prompt)).not.toContain("First");
});

test("review chat: no CLI, rescan, errors and disabling chat", async ({ page }) => {
  await fixture(page, []);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.getByTestId("chat-toggle").click();
  await expect(page.getByText(/Install and sign in/)).toBeVisible();
  // Let the out-of-process card frame finish resizing before the first pointer action.
  await page.getByTestId("review-chat").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await page.evaluate(() => { window.installed = ["codex"]; });
  await page.getByRole("button", { name: "Scan again" }).click();
  const input = page.getByTestId("chat-input");
  await input.fill("fail");
  await input.press("Enter");
  await expect(page.getByRole("alert")).toContainText("couldn’t connect");
  await expect(input).toHaveValue("fail");
  await page.goto("./#/settings");
  await page.getByTestId("chat-enabled").uncheck();
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await expect(page.getByTestId("chat-toggle")).toHaveCount(0);
  await expect(input).toHaveCount(0);
});

test("review chat: changing cards cancels the old request and keeps the pane open for a fresh chat", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await pick(page.getByTestId("chat-agent"), "Antigravity");
  const divider = page.getByRole("separator");
  await divider.press("Home");
  await input.fill("previous topic");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("Reply from agy");
  await input.fill("wait");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.requests.length)).toBe(2);
  await input.fill("unsent draft");
  await page.getByTestId("rate-good").click();
  await waitSide(page, "question");
  await expect.poll(() => page.evaluate(() => window.stops)).toBe(1);
  await expect(input).toBeVisible();
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("log")).toBeEmpty();
  await expect(divider).toHaveAttribute("aria-valuenow", "312");
  await expect(page.getByTestId("chat-agent")).toHaveText("Antigravity");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  await expect(input).toBeHidden();
  await page.keyboard.press("c");
  await expect(input).toBeFocused();
  await input.fill("next topic");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("Reply from agy");
  const next = await page.evaluate(() => window.requests.at(-1)!.prompt);
  expect(next).toContain("Second card");
  expect(next).not.toMatch(/First card|previous topic|Reply from agy|unsent draft/);
  await input.press("Escape");
  await expect(input).toBeHidden();
});

test("review chat: preview a question edit, apply in place and undo without rating", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  const qa = cardFrame(page).locator("#qa");
  const fields = () => page.evaluate(async () => (await window.__wenguDb!.study(null)).card!.knowledgePoint.fields);
  await input.fill("rewrite question");
  await input.press("Enter");
  const apply = page.getByTestId("chat-edit-apply");
  await expect(apply).toBeVisible();
  await expect(page.getByRole("log")).toContainText("Revised question");
  await expect(page.getByRole("log")).not.toContainText("wengu-front");
  const edit = page.locator(".chat-edit");
  await expect(edit).toContainText("First card");
  await edit.getByRole("button", { name: "Preview" }).click();
  await expect(edit).not.toContainText("First card");
  await expect(edit).toContainText("Revised question");
  await edit.getByRole("button", { name: "Compare" }).click();
  await expect(edit).toContainText("First card");
  expect(await fields()).toEqual(["First card", "Back"]);
  await apply.click();
  await expect(page.getByTestId("chat-edit-applied")).toBeVisible();
  await expect(qa).toContainText("Revised question");
  await waitSide(page, "answer");
  await expect(page.getByRole("log")).toContainText("rewrite question");
  expect(await fields()).toEqual(["Revised question", "Back"]);
  await page.getByTestId("chat-toggle").click();
  await page.keyboard.press("z");
  await expect(qa).toContainText("First card");
  expect(await fields()).toEqual(["First card", "Back"]);
  expect(await page.evaluate(async () => (await window.__wenguDb!.info()).counts.reviewLog)).toBe(0);
});

test("review chat: compare a partial edit and an addition, keep the original or apply and undo both", async ({ page }) => {
  await fixture(page);
  const original = ["网格回溯中，哪些格子要剪掉？", "越界的格子、不满足题目条件的格子、当前路径已经走过的格子。"];
  const question = "网格回溯中，哪些格子应该直接跳过？";
  const added = "回溯时要撤销标记，让其他路径仍能使用这个格子。";
  await page.evaluate(async ({ original, question, added }) => {
    const db = window.__wenguDb!;
    const { id } = (await db.study(null)).card!.knowledgePoint;
    await db.updateKnowledgePoint({ id, fields: original });
    window.wenguDesktop!.chat!.ask = async (_agent, prompt, delta) => {
      if (prompt.input.endsWith("Why?")) {
        delta("So other paths can use the cell.");
        return null;
      }
      delta("```wengu-front\n" + question + "\n```\n\n");
      delta("```wengu-back\n" + original[1] + "\n\n" + added + "\n```");
      return null;
    };
  }, { original, question, added });
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("Rephrase and add a reminder");
  await input.press("Enter");
  const edit = page.locator(".chat-edit");
  const removed = edit.locator("del");
  await expect(removed).toHaveText("要剪掉");
  await expect(removed).toHaveCSS("text-decoration-line", "none");
  expect(await removed.evaluate(el => {
    const style = getComputedStyle(el), body = getComputedStyle(el.parentElement!);
    return style.color === body.color && style.fontWeight === body.fontWeight && style.backgroundColor !== "rgba(0, 0, 0, 0)";
  })).toBe(true);
  await expect(edit.locator("mark")).toHaveText("应该直接跳过");
  await expect(edit).toContainText(added);
  expect((await edit.innerText()).split(original[1]!)).toHaveLength(2);
  const fields = () => page.evaluate(async () => (await window.__wenguDb!.study(null)).card!.knowledgePoint.fields);
  await edit.getByRole("button", { name: "Keep original" }).click();
  await expect(edit).not.toContainText(added);
  expect(await fields()).toEqual(original);
  await page.getByTestId("chat-toggle").click();
  await page.getByTestId("chat-toggle").click();
  await expect(edit).not.toContainText(added);
  await edit.getByRole("button", { name: "Review changes" }).click();
  const apply = edit.getByRole("button", { name: "Apply both" });
  await apply.click();
  await expect(edit.getByTestId("chat-edit-applied")).toBeVisible();
  expect(await fields()).toEqual([question, original[1] + "<br><br>" + added]);
  await edit.getByRole("button", { name: "Undo" }).click();
  await expect(apply).toBeEnabled();
  await expect(removed).toHaveText("要剪掉");
  await expect(page.getByRole("log")).toContainText("Rephrase and add a reminder");
  await expect(cardFrame(page).locator("#qa")).toContainText(original[0]!);
  await waitSide(page, "answer");
  expect(await fields()).toEqual(original);
  await input.fill("Why?");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("So other paths can use the cell.");
});

test("review chat: edit the revealed answer, then protect a newer edit from a stale suggestion", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("rewrite answer");
  await input.press("Enter");
  await page.getByRole("button", { name: "Apply to answer" }).click();
  await expect(cardFrame(page).locator("#qa")).toContainText("Revised answer");
  await expect(page.getByTestId("chat-edit-applied")).toBeVisible();
  await input.fill("rewrite question");
  await input.press("Enter");
  const apply = page.getByRole("button", { name: "Apply to question" });
  await expect(apply).toBeVisible();
  const fields = await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const { id, fields } = (await db.study(null)).card!.knowledgePoint;
    await db.updateKnowledgePoint({ id, fields: ["A concurrent revision", "Revised answer"] });
    return fields;
  });
  expect(fields).toEqual(["First card", "Revised answer"]);
  await apply.click();
  await expect(page.getByRole("log").getByRole("alert")).toContainText("The card has changed");
  const earlier = page.locator(".chat-edit").first();
  await earlier.getByRole("button", { name: "Undo" }).click();
  await expect(earlier.getByRole("alert")).toContainText("A newer action");
  expect(await page.evaluate(async () => (await window.__wenguDb!.study(null)).card!.knowledgePoint.fields))
    .toEqual(["A concurrent revision", "Revised answer"]);
});

test("review chat: a reply cannot edit an unrevealed answer or a detached card", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  for (const message of ["rewrite answer", "rewrite question"]) {
    if (message === "rewrite question") await page.getByTitle("Remove card text").click();
    await input.fill(message);
    await input.press("Enter");
    await expect.poll(() => page.evaluate(() => window.requests.at(-1)?.prompt)).toContain(message);
    await expect(page.getByRole("log")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("chat-edit-apply")).toHaveCount(0);
  }
  expect(await page.evaluate(async () => (await window.__wenguDb!.study(null)).card!.knowledgePoint.fields)).toEqual(["First card", "Back"]);
});

test("review chat: a long answer opens at the start and leaves room for rating in a small window", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 400 });
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("Space");
  await waitSide(page, "answer");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("long reply");
  await input.press("Enter");
  const log = page.getByRole("log");
  await expect(log).toContainText("Start here");
  expect(await log.evaluate(el => el.scrollTop === 0 && el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(page.getByTestId("rate-good")).toBeInViewport();
  await expect(input).toBeInViewport();
});

test("review chat: drag to resize, cap the width, reopen and reset the side pane", async ({ page }) => {
  const desktop = { width: 1600, height: 840 };
  await page.setViewportSize(desktop);
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const pane = page.getByTestId("review-chat");
  const width = () => pane.evaluate(el => el.getBoundingClientRect().width);
  const divider = page.getByRole("separator");
  await expect(divider).toHaveAttribute("aria-orientation", "vertical");
  const initial = await width();
  await divider.hover();
  const box = (await divider.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.down();
  await page.mouse.move(x - 80, y, { steps: 4 });
  await expect.poll(width).toBeGreaterThan(initial);
  await page.mouse.move(x - 600, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBe(720);
  await page.keyboard.press("Escape");
  await expect(pane).toBeHidden();
  await page.keyboard.press("c");
  await expect.poll(width).toBe(720);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(width).toBe(512);
  await page.setViewportSize(desktop);
  await expect.poll(width).toBe(720);
  await divider.press("ArrowRight");
  await expect.poll(width).toBe(704);
  await divider.press("Home");
  await expect.poll(width).toBe(312);
  await divider.dblclick();
  await expect.poll(width).toBe(initial);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pane).toBeVisible();
  await expect(divider).toBeHidden();
});

test("review chat: streamed Markdown tables, lists and math fit a narrow pane without loading untrusted images", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 708 });
  const images: string[] = [];
  await page.route("https://chat-image.invalid/**", route => {
    images.push(route.request().url());
    return route.abort();
  });
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("markdown reply");
  await input.press("Enter");
  const reply = page.locator(".chat-reply");
  await expect(reply.locator("th")).toHaveText(["因素", "含义", "问题"]);
  await expect(reply.locator("tbody tr")).toHaveCount(2);
  await expect(reply.locator("tbody td").last()).toHaveText("最多连续做多少次选择？");
  await expect(reply.locator("ul li")).toHaveCount(2);
  await expect(reply.locator("ol li")).toHaveText(["选起点", "搜索"]);
  await expect(reply.locator("ul math")).toHaveCount(1);
  await expect(reply.locator("math msup")).toHaveCount(1);
  await expect(reply.locator("code")).toHaveText(["$x$", "\\[x^2\\]"]);
  await expect(page.getByRole("log")).toHaveAttribute("aria-busy", "false");
  await expect(reply.locator("math")).toHaveCount(2);
  await expect(reply.locator("img, script, [onerror]")).toHaveCount(0);
  expect(await page.evaluate(() => document.body.dataset.injected)).toBeUndefined();
  expect(images).toEqual([]);
  expect(await page.getByRole("log").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(input).toBeInViewport();
});

test("review chat: links, tasks and wide math stay within the reply", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 708 });
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("extended syntax");
  await input.press("Enter");
  const reply = page.locator(".chat-reply");
  await expect(reply.locator("h2")).toHaveText("Steps");
  await expect(reply.locator("math mfrac")).toHaveCount(1);
  await expect(reply.locator("p math mi")).toHaveCount(48);
  await expect(reply).toContainText("\\notARealCommand{x}");
  await expect(reply.locator("s")).toHaveText("Done");
  await expect(reply.getByRole("checkbox")).toBeDisabled();
  await expect(reply.locator("[href]")).toHaveCount(1);
  await expect(reply.locator("blockquote a")).toHaveAttribute("rel", /noreferrer/);
  expect(await reply.locator(".chat-table").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await page.getByRole("log").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("review chat: streamed code highlights known languages and copies the exact source", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text: string) { document.body.dataset.copied = text; } },
    });
  });
  await page.keyboard.press("c");
  const input = page.getByTestId("chat-input");
  await input.fill("code samples");
  await input.press("Enter");
  const reply = page.locator(".chat-reply");
  const blocks = reply.locator(".chat-code");
  const python = blocks.first();
  await expect(python.locator("pre code")).toContainText("ret");
  await expect(page.getByTestId("chat-stop")).toBeVisible();
  await expect(page.getByRole("log").getByRole("status")).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("finish-code")));
  await expect(python.locator(".chat-code-head")).toContainText(/python/i);
  await expect(python.locator(".hljs-keyword")).toContainText(["return"]);
  const highlight = page.locator("pre code [class^=hljs-]");
  await expect(blocks.filter({ has: highlight })).toHaveCount(12);
  await expect(blocks.filter({ hasNot: highlight }).locator("code")).toHaveText(["<script>bad()</script>", "const n = 1;"]);
  await expect(reply.locator("img, script, [onerror]")).toHaveCount(0);
  await expect(reply.locator("math msup")).toHaveCount(1);
  await python.getByRole("button", { name: /copy/i }).click();
  await expect(python.getByRole("button", { name: /copied/i })).toBeVisible();
  expect(await page.evaluate(() => document.body.dataset.copied)).toBe("def small(x):\n    return x < 2 and x > 0\n");
});

test("review in a browser: card info is on demand and chat offers API keys only", async ({ page }) => {
  await openApp(page, { settings: { whyOpen: true } });
  await expect(page.getByTestId("welcome")).toBeVisible();
  await page.evaluate(async () => {
    const db = window.__wenguDb!;
    const deckId = await db.createDeck("Read only");
    const noteTypeId = await db.createStockNoteType("basic");
    await db.addKnowledgePoint({ deckId, noteTypeId, fields: ["Question", "Answer"] });
  });
  await page.goto("./#/review");
  await waitSide(page, "question");
  await expect(page.getByTestId("review-chat")).toHaveCount(0);
  await page.getByTestId("chat-toggle").click();
  await expect(page.getByRole("button", { name: "Add API key" })).toBeVisible();
  await expect(page.getByTestId("review-chat")).not.toContainText("Codex");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Card info/ }).click();
  await expect(page.getByTestId("card-info")).toContainText("Read only");
  await page.keyboard.press("Escape");
  await waitSide(page, "question");
});

test("review chat: an unavailable default requires an explicit choice, closing stops the agent", async ({ page }) => {
  await fixture(page);
  await page.goto("./#/settings");
  await pick(page.getByTestId("chat-default"), "Antigravity");
  await page.evaluate(() => { window.installed = ["codex"]; });
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await expect(page.getByText(/Couldn’t find Antigravity/)).toBeVisible();
  await expect(page.getByTestId("chat-input")).toHaveCount(0);
  await pick(page.getByRole("combobox", { name: "Choose a service" }), "Codex");
  const input = page.getByTestId("chat-input");
  await expect(input).toBeFocused();
  await input.fill("wait");
  await input.press("Enter");
  await expect.poll(() => page.evaluate(() => window.requests.map(r => r.agent))).toEqual(["codex"]);
  const status = page.getByRole("log").getByRole("status");
  await expect(status).toHaveText("Waiting for Codex…");
  const mark = status.locator('svg[aria-hidden="true"]');
  await expect(mark).toBeVisible();
  const animations = () => mark.evaluate(el => el.getAnimations({ subtree: true }).length);
  expect(await animations()).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animations).toBe(0);
  await expect(mark).toBeVisible();
  await page.getByTestId("chat-toggle").click();
  await expect.poll(() => page.evaluate(() => window.stops)).toBe(1);
  await page.keyboard.press("c");
  await expect(input).toHaveValue("wait");
  await expect(status).toHaveCount(0);
  await expect(page.getByTestId("chat-stop")).not.toBeVisible();
});

test("review chat: a key can be added without any local agents and changes isolate old turns", async ({ page }) => {
  await fixture(page, []);
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await page.getByTestId("review-chat").evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await page.getByRole("button", { name: "Add API key" }).click();
  const settleDialog = () => page.getByRole("dialog").last().evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await settleDialog();
  const providers = page.getByTestId("api-provider");
  await providers.click();
  await expect(page.getByRole("option")).toHaveText(["OpenAI", "Anthropic", "Google", "OpenRouter", "OpenAI compatible"]);
  await page.getByRole("option", { name: "Google", exact: true }).click();
  const key = page.getByTestId("api-key");
  const save = page.getByTestId("api-save");
  await key.fill("fixture");
  await pick(providers, "OpenAI compatible");
  await expect(key).toHaveValue("");
  const address = page.getByTestId("api-base-url");
  await address.fill("http://example.test/v1");
  await key.fill("fixture");
  await page.getByTestId("api-model").fill("my-model");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("HTTPS");
  await address.fill("https://example.test/v1");
  await key.fill("fixture");
  await save.click();
  const input = page.getByTestId("chat-input");
  await expect(input).toBeFocused();
  await expect(page.getByTestId("chat-agent")).toContainText("my-model");
  await input.fill("old question");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("Reply from compatible");
  await page.getByRole("button", { name: "Review chat" }).click();
  await settleDialog();
  await page.getByTestId("chat-api-manage").click();
  await expect(key).toHaveValue("");
  await address.fill("https://other.test/v1");
  await save.click();
  await expect(page.getByRole("alert")).toContainText("valid API key");
  await key.fill("other-fixture");
  await save.click();
  await expect(key).toBeHidden();
  await expect(page.getByText("https://other.test/v1")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();
  await expect(page.getByRole("log")).toBeEmpty();
  await input.fill("new question");
  await input.press("Enter");
  await expect(page.getByRole("log")).toContainText("Reply from compatible");
  const requests = await page.evaluate(() => window.requests);
  expect(requests.map(r => r.revision)).toEqual(["1", "2"]);
  expect(requests[1]!.prompt).toContain("Wengu");
  expect(requests[1]!.prompt).not.toMatch(/fixture|old question|Reply from compatible/);
});

test("review chat: an unrecognized saved service requires a deliberate new choice", async ({ page }) => {
  await fixture(page);
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("wengu.settings.v1")!);
    localStorage.setItem("wengu.settings.v1", JSON.stringify({ ...saved, chatAgent: "removed-provider" }));
  });
  await page.reload();
  await page.goto("./#/review");
  await waitSide(page, "question");
  await page.keyboard.press("c");
  await expect(page.getByText(/no longer available/)).toBeVisible();
  await expect(page.getByTestId("chat-input")).not.toBeVisible();
  await pick(page.getByRole("combobox", { name: "Choose a service" }), "Codex");
  await expect(page.getByTestId("chat-input")).toBeFocused();
  expect(await page.evaluate(() => window.requests)).toEqual([]);
});
