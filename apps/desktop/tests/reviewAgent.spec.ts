import { test } from "@playwright/test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { listReviewAgents, runReviewAgent, type AgentId } from "../src/reviewAgent.ts";

test.skip(process.platform === "win32", "Fixtures use executable scripts with a POSIX shebang");
let dir: string;
const originalPath = process.env.PATH;
const ids: AgentId[] = ["codex", "claude", "agy"];

test.beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "wengu fake cli "));
  process.env.PATH = dir + path.delimiter + originalPath;
});
test.afterEach(async () => {
  process.env.PATH = originalPath;
  await rm(dir, { recursive: true, force: true });
});

async function fake(id: AgentId, script: string) {
  await writeFile(path.join(dir, id), `#!/usr/bin/env node
const assert = require("node:assert/strict");
const args = process.argv.slice(2);
assert(!args.join(" ").includes("question"));
const send = (data) => console.log(JSON.stringify(data));
const input = () => require("node:fs").readFileSync(0, "utf8");
${script}`, { mode: 0o700 });
}

async function ask(id: AgentId, onDelta?: () => void, signal = new AbortController().signal) {
  let text = "";
  await runReviewAgent(id, "question", signal, (part) => { text += part; onDelta?.(); });
  return text;
}

test("review chat only forwards assistant replies from local CLI streams", async () => {
  await fake("codex", `
    assert.equal(input(), "question");
    assert(args.includes("--ignore-user-config") && args.includes("read-only") && args.includes("--ephemeral"));
    send({ type: "item.completed", item: { type: "reasoning", text: "private" } });
    send({ type: "item.completed", item: { type: "agent_message", text: "温故" } });
  `);
  await fake("claude", `
    assert.equal(input(), "question");
    assert.equal(args[args.indexOf("--tools") + 1], "");
    for (const text of ["温", "故"]) send({ type: "stream_event", event: { delta: { type: "text_delta", text } } });
    send({ type: "result", result: "温故" });
  `);
  await fake("agy", `
    assert.equal(JSON.parse(input()).message.content, "question");
    assert(JSON.parse(args[args.indexOf("--settings") + 1]).permissions.deny.includes("command(*)"));
    send({ event: "step_update", step_update: { step_type: "tool", text_delta: "private" } });
    send({ event: "result", result: { status: "SUCCESS", response: "温故" } });
  `);
  assert.deepEqual(await listReviewAgents(), ids);
  for (const id of ids) assert.equal(await ask(id), "温故", id);
});

test("review chat handles incompatible CLIs, redacts errors and stops a busy process", async () => {
  await fake("agy", 'console.error("unknown flag: --no-server"); process.exit(1)');
  await assert.rejects(ask("agy"), { message: "unsupported" });
  await fake("codex", 'console.error("Not logged in: private credential"); process.exit(1)');
  await assert.rejects(ask("codex"), { message: "auth" });
  await fake("claude", `
    send({ type: "stream_event", event: { delta: { type: "text_delta", text: "start" } } });
    setInterval(() => {}, 1000);
  `);
  const controller = new AbortController();
  await assert.rejects(ask("claude", () => controller.abort(), controller.signal), { message: "cancelled" });
});
