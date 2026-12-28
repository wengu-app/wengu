/**
 * Local agents over MCP: the local discovery descriptor starts `wengu-mcp`, which relays tool calls to the running app.
 * Covers access off (no socket), adding notes (visible in the app, with the agent's tag and an undo toast), errors
 * returned to the agent, and the agent list in Settings.
 */
import { expect, test } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";

import { lineReader, MAX_LINE } from "../src/agentBridge.ts";
import { launch, useTestSettings, waitSide, type Running } from "./launch.ts";
import { agentCommand, startMcp } from "./mcp-client.ts";

test("agent messages preserve split UTF-8 characters and enforce the byte limit", () => {
  const lines: string[] = [];
  const read = lineReader((line) => lines.push(line));
  const message = Buffer.from("温故\nnext\n");
  expect(read(message.subarray(0, 2))).toBe(true);
  expect(read(message.subarray(2))).toBe(true);
  expect(read(Buffer.alloc(MAX_LINE + 1, 65))).toBe(false);
  const oversized = Buffer.alloc(MAX_LINE + 2, 65);
  oversized[oversized.length - 1] = 10;
  expect(lineReader((line) => lines.push(line))(oversized)).toBe(false);
  expect(lines).toEqual(["温故", "next"]);
});

let app: Running;
test.afterEach(async () => {
  await app?.close();
});

test("an agent adds notes through MCP while access is on", async () => {
  app = await launch();
  const { page } = app;
  await useTestSettings(page);
  await page.evaluate(() => (location.hash = "#/settings"));
  const access = page.getByTestId("agent-access");
  await expect(access).not.toBeChecked();
  await access.check();
  const command = await agentCommand(app.userDataDir);
  expect(path.basename(command[0]!)).toMatch(/^wengu-mcp(\.exe)?$/);
  expect(command).not.toContain("--mcp");
  expect(command).toContain(`--wengu-profile=${app.userDataDir}`);
  await expect(page.getByTestId("agent-prompt")).toContainText("https://wengu.dev/llms.txt");
  await expect(page.getByTestId("agent-settings")).not.toContainText(/Claude|MCP|--wengu-profile/i);
  await page.getByTestId("agent-copy").click();
  await expect(page.getByTestId("agent-copy")).toHaveText("Copied");
  const socket = path.join(app.userDataDir, "agent.sock");
  await expect.poll(() => existsSync(socket)).toBe(true);

  const mcp = await startMcp(command);
  try {
    const tools = (await mcp.request("tools/list")).result!["tools"] as { name: string }[];
    expect(tools.map((t) => t.name)).toEqual([
      "list_decks",
      "list_note_types",
      "search_notes",
      "get_note",
      "create_deck",
      "add_notes",
      "update_note",
      "list_weak_notes",
      "get_card_design_guide",
      "create_artifact_card","create_visual_work","update_visual_work","bind_visual_cards","list_visual_works","get_visual_work",
      "remove_visual_card",
    ]);

    const guide = await mcp.call("get_card_design_guide", { style: "paper" });
    expect(guide.isError).toBe(false);
    expect(guide.data).toMatchObject({ uri: "wengu://guide/card-design", style: "paper" });
    expect((guide.data as { guide: string }).guide).toContain("--wg-bg");

    const resList = (await mcp.request("resources/list")).result!["resources"] as { uri: string }[];
    expect(resList.map((r) => r.uri)).toContain("wengu://guide/card-design");
    const resRead = (await mcp.request("resources/read", { uri: "wengu://guide/card-design" })).result!["contents"] as { text: string }[];
    expect(resRead[0]?.text).toContain("Wengu Visual Card Design Guide");

    const added = await mcp.call("add_notes", {
      deck: "Agent::Biology",
      notes: [{ fields: { Front: "What makes ATP?", Back: "Mitochondria" }, tags: ["bio"] }, { fields: { Front: "Where are proteins made?", Back: "Ribosomes" } }],
    });
    expect(added.isError).toBe(false);
    expect(added.data).toMatchObject({ deck: { name: "Agent::Biology" }, noteType: "Basic", tag: "agent::test-agent" });

    // the app shows it at once, and the batch can be undone from the toast
    await expect(page.locator(".toast").filter({ hasText: "Test Agent added 2 notes to Agent::Biology" })).toBeVisible();
    const found = await mcp.call("search_notes", { tags: ["agent::test-agent"] });
    expect(found.data).toMatchObject({ total: 2 });

    // input errors reach the agent; nothing is written
    const bad = await mcp.call("add_notes", { deck: "Agent::Biology", notes: [{ fields: { Question: "?" } }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('"Basic" has no field "Question"; its fields are Front, Back');

    // the agent is listed in Settings
    await page.evaluate(() => (location.hash = "#/decks"));
    await page.evaluate(() => (location.hash = "#/settings"));
    const row = page.getByTestId("agent-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Test Agent");
    await expect(row).toContainText("9.9");
    await expect(row).toContainText("2 notes added");
    await expect(row).toContainText("agent::test-agent");

    // the deck is in the deck list
    await page.evaluate(() => (location.hash = "#/decks"));
    await expect(page.getByText("Biology", { exact: true }).first()).toBeVisible();

    // access off: the socket closes and the agent is told what to do
    await page.evaluate(() => (location.hash = "#/settings"));
    await page.getByTestId("agent-access").uncheck();
    await expect.poll(() => existsSync(path.join(app.userDataDir, "agent.json"))).toBe(false);
    await expect.poll(() => existsSync(socket)).toBe(false);
    const off = await mcp.call("list_decks", {});
    expect(off.isError).toBe(true);
    expect(off.text).toContain("Allow local agents");
  } finally {
    expect(await mcp.close()).toBe(0);
  }
});

test("undo from the toast removes the whole batch", async () => {
  app = await launch();
  const { page } = app;
  await useTestSettings(page);
  await page.evaluate(() => (location.hash = "#/settings"));
  await page.getByTestId("agent-access").check();
  const mcp = await startMcp(await agentCommand(app.userDataDir));
  try {
    const notes = Array.from({ length: 5 }, (_, i) => ({ fields: [`front ${i}`, `back ${i}`] }));
    expect((await mcp.call("add_notes", { deck: "Batch", notes })).isError).toBe(false);
    const toast = page.locator(".toast").filter({ hasText: "added 5 notes" });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => ((await mcp.call("search_notes", { deck: "Batch" })).data as { total: number }).total).toBe(0);
  } finally {
    await mcp.close();
  }
});

const GOOD_SVG_VISUAL=`<main class="wg-card" data-phase="question">Membrane<svg><circle cx="25" cy="25" r="20"/></svg>
<div class="wg-card-feedback" hidden>Bilayer</div></main>
<script>wengu.onPhaseChange(p=>{document.querySelector("main").dataset.phase=p;const a=document.querySelector(".wg-card-feedback");a.hidden=false;a.classList.add("show")})</script>`;

test("create_artifact_card runs static and offscreen sandbox verification over MCP, renders in review, and can be removed", async () => {
  app = await launch();
  const { page } = app;
  await useTestSettings(page);
  await page.evaluate(() => (location.hash = "#/settings"));
  await page.getByTestId("agent-access").check();
  const mcp = await startMcp(await agentCommand(app.userDataDir));
  try {
    const added = await mcp.call("add_notes", {
      deck: "Bio::Visual",
      notes: [{ fields: { Front: "Membrane permeability?", Back: "Phospholipid bilayer" } }],
    });
    expect(added.isError).toBe(false);
    const noteId = (added.data as { added: { id: number }[] }).added[0]!.id;

    // 1. Blocked API is rejected cleanly by static check with structured diagnostics.
    const bad = await mcp.call("create_artifact_card", {
      noteId,
      workTitle: "Bad Visual",
      html: "<script>fetch('https://example.com')</script>",
    });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("blocked-api");

    // 2. Valid card passes static + real offscreen sandbox verification in both phases.
    const saved = await mcp.call("create_artifact_card", {
      noteId,
      workTitle: "Membrane Bilayer",
      html: GOOD_SVG_VISUAL,
    });
    expect(saved.isError, saved.text).toBe(false);
    expect(saved.data).toMatchObject({ noteId, verified: true, title: "Membrane Bilayer", replaced: false });
    await expect(page.locator(".toast").filter({ hasText: 'attached visual card “Membrane Bilayer”' })).toBeVisible();

    // 3. Reviewer loads the visual card and flips in place.
    await page.evaluate(() => (location.hash = "#/review"));
    await waitSide(page, "question");
    await expect(page.getByTestId("visual-card")).toBeVisible();
    const vFrame = page.frameLocator('[data-testid="visual-card"] iframe');
    await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "question");
    await page.keyboard.press("Space");
    await waitSide(page, "answer");
    await expect(vFrame.locator(".wg-card")).toHaveAttribute("data-phase", "reveal");
    await expect(vFrame.locator(".wg-card-feedback.show")).toBeVisible();

    const created = await mcp.call("create_visual_work", {title:"Cells", html:GOOD_SVG_VISUAL});
    expect(created.isError, created.text).toBe(false);
    const {workId, bundleId} = created.data as {workId:string; bundleId:string};
    const works = await mcp.call("list_visual_works", {query:"Cells"});
    expect(JSON.parse(works.text)).toEqual([expect.objectContaining({workId, bundleId})]);
    const updated = await mcp.call("update_visual_work", {workId, html:GOOD_SVG_VISUAL.replace("Membrane","Cell membrane")});
    expect(updated.data).toMatchObject({workId, bundleId:expect.not.stringMatching(bundleId)});
    const fetched = await mcp.call("get_visual_work", {workId});
    expect(fetched.data).toMatchObject({html:expect.stringContaining("Cell membrane")});
    const bound = await mcp.call("bind_visual_cards", {workId, cards:[{noteId, ord:0, props:{target:"lipid"}}]});
    expect(bound.data).toEqual({bound:1});

    // 4. Remove via MCP leaves the underlying text note ready to study.
    const removed = await mcp.call("remove_visual_card", { noteId });
    expect(removed.isError).toBe(false);
    expect(removed.data).toEqual({ removed: 1 });
    await page.evaluate(() => (location.hash = "#/decks"));
    await page.evaluate(() => (location.hash = "#/review"));
    await waitSide(page, "question");
    await expect(page.getByTestId("visual-card")).toHaveCount(0);
    await expect(page.getByTestId("card-frame")).not.toHaveClass(/is-hidden/);
  } finally {
    await mcp.close();
  }
});
