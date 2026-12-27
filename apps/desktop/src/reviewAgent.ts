/**
 * One subprocess per review question. Only the selected CLI receives the prompt, over stdin.
 * No shell, repository, Wengu database, MCP bridge, or provider credentials supplied by the UI.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { chatAgents, type ChatAgent } from "../../web/src/lib/reviewChat.ts";

const agents = Object.keys(chatAgents) as ChatAgent[];
export type AgentId = ChatAgent;
const windows = process.platform === "win32";
const maxReply = 128 * 1024;

// Finder-launched apps generally do not inherit the interactive shell's PATH.
function directories() {
  const home = homedir();
  const roots = [
    ...(process.env.PATH ?? "").split(path.delimiter),
    path.join(home, ".local", "bin"),
    ...(windows
      ? [path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "npm")]
      : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", path.join(home, ".volta", "bin")]),
  ];
  return [...new Set(roots.filter((dir) => path.isAbsolute(dir)))];
}

async function executable(file: string) {
  try {
    await access(file, constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function resolveAgent(id: AgentId, dirs: string[]) {
  if (!agents.includes(id)) return;
  // Never pass a .cmd wrapper to cmd.exe. Run the npm package entry point directly with node.
  const npm = { codex: "@openai/codex/bin/codex.js", claude: "@anthropic-ai/claude-code/cli.js", agy: "" }[id];
  for (const dir of dirs) {
    const file = path.join(dir, windows ? id + ".exe" : id);
    if (await executable(file)) return { file, prefix: [] as string[] };
    if (windows && npm) {
      const script = path.join(dir, "node_modules", npm);
      if (await executable(script)) {
        for (const root of dirs) {
          const node = path.join(root, "node.exe");
          if (await executable(node)) return { file: node, prefix: [script] };
        }
      }
    }
  }
}

/** Discovery never starts a CLI, asks for login, or sends card text. */
export async function listReviewAgents(): Promise<AgentId[]> {
  const dirs = directories();
  const installed = await Promise.all(agents.map((id) => resolveAgent(id, dirs)));
  return agents.filter((_, index) => installed[index]);
}

const args = {
  // Overriding mcp_servers={} merges with the user config and leaves configured servers enabled.
  // This switch still uses the CLI's own login. Never trust or write into the working project.
  codex: ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
    "--sandbox", "read-only", "--web-search", "disabled", "--no-subagents", "--no-read-memories",
    "-c", "project_doc_max_bytes=0", "--disable", "shell_tool", "--disable", "apps", "--disable", "hooks",
    "--disable", "plugins", "--disable", "browser_use", "--disable", "computer_use", "-"],
  claude: ["--print", "--safe-mode", "--tools", "", "--strict-mcp-config", "--permission-mode", "dontAsk",
    "--disable-slash-commands", "--no-session-persistence", "--output-format", "stream-json",
    "--verbose", "--include-partial-messages"],
  // Headless mode supports per-run deny rules for Antigravity.
  agy: ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server",
    "--disable-slash-commands", "--sandbox", "--settings", JSON.stringify({
      toolPermission: "strict", allowNonWorkspaceAccess: false,
      permissions: { deny: ["read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)",
        "command(*)", "mcp(*)"] },
    })],
};

// CLI errors can contain paths, headers, or the prompt. Only expose the error category.
function failure(message: string) {
  if (/unknown (argument|option|flag)|unrecognized option|unexpected argument|flag provided but not defined/i.test(message)) return "unsupported";
  if (/not logged in|log ?in|sign ?in|unauthori[sz]ed|unauthenticated|auth(entication)? (required|failed)|invalid api key|\b401\b/i.test(message)) return "auth";
  if (/connection (error|refused)|ECONNREFUSED|ENOTFOUND|failed to connect|could not connect|unable to connect/i.test(message)) return "connection";
  return "failed";
}

function stop(child: ChildProcess) {
  if (!child.pid) return;
  if (windows) {
    const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    execFile(taskkill, ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, (err) => {
      if (err) child.kill();
    });
  } else {
    // Also stop children of node shims, even when the shim itself has already exited.
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
}

export async function runReviewAgent(id: AgentId, prompt: string, signal: AbortSignal, onDelta: (text: string) => void): Promise<void> {
  const dirs = directories();
  const command = await resolveAgent(id, dirs);
  if (signal.aborted) throw new Error("cancelled");
  if (!command) throw new Error("unavailable");
  const cwd = await mkdtemp(path.join(tmpdir(), "wengu-review-"));
  const env = { ...process.env, ...(id === "claude" && { CLAUDE_CODE_MAX_RETRIES: "1" }), PATH: dirs.join(path.delimiter), PWD: cwd, NO_COLOR: "1" };
  const { file, prefix } = command;
  try {
    if (signal.aborted) throw new Error("cancelled");
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, [...prefix, ...args[id]], { cwd, env, detached: !windows, windowsHide: true });
      let done = false;
      let diagnostics = "";
      let output = "";
      let bytes = 0;
      let buffer = "";
      const timer = setTimeout(() => finish("timeout"), 120_000);
      const cancel = () => finish("cancelled");
      signal.addEventListener("abort", cancel, { once: true });

      function finish(error?: string, closed = false) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (!closed) stop(child);
        if (error || !output.trim()) reject(new Error(error ?? failure(diagnostics)));
        else resolve();
      }

      function emit(text: unknown) {
        if (done || typeof text !== "string" || !text) return;
        if (output.length + text.length > maxReply) return finish("limit");
        output += text;
        onDelta(text);
      }

      function line(raw: string) {
        if (done || !raw.trim()) return;
        let packet;
        try { packet = JSON.parse(raw); } catch { return; }
        if (!packet || typeof packet !== "object") return;
        if (id === "codex") {
          if (packet.type === "turn.failed") finish(failure(String(packet.error?.message)));
          if (packet.type === "error") diagnostics = String(packet.message).slice(-4096);
          if (packet.type === "item.completed" && packet.item?.type === "agent_message" && packet.item.phase !== "commentary") {
            emit(packet.item.text);
          }
        } else if (id === "claude") {
          const delta = packet.event?.delta;
          if (packet.type === "stream_event" && delta?.type === "text_delta") emit(delta.text);
          if (packet.type === "assistant" && packet.error) {
            const message = packet.message?.content?.[0]?.text;
            return finish(failure(String(message ?? packet.error)));
          }
          if (packet.type === "result") {
            if (packet.is_error) return finish(failure(String(packet.result)));
            if (!output) emit(packet.result);
          }
        } else if (id === "agy") {
          if (packet.event === "step_update" && packet.step_update?.step_type === "agent_response") emit(packet.step_update.text_delta);
          if (packet.event === "result") {
            if (packet.result?.status !== "SUCCESS") return finish(failure(String(packet.result?.error)));
            if (!output) emit(packet.result.response);
          }
        }
      }

      child.on("error", () => finish("unavailable"));
      child.stdin.on("error", () => { /* EPIPE on early CLI exit: use the exit status and stderr. */ });
      child.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostics = (diagnostics + chunk).slice(-4096); });
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        bytes += Buffer.byteLength(chunk);
        if (bytes > 4 * 1024 * 1024) return finish("limit");
        const lines = (buffer + chunk).split("\n");
        buffer = lines.pop()!;
        for (const raw of lines) line(raw);
      });
      child.on("close", (code) => {
        line(buffer);
        finish(code === 0 ? undefined : failure(diagnostics), true);
      });

      if (id === "agy") child.stdin.end(JSON.stringify({ event: "user", message: { content: prompt } }) + "\n");
      else child.stdin.end(prompt);
    });
  } catch (error) {
    if (signal.aborted) throw new Error("cancelled");
    if (error instanceof Error && /^(unsupported|failed|auth|timeout|limit|unavailable|connection)$/.test(error.message)) throw error;
    throw new Error("failed");
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
  }
}
