import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const args = process.argv.slice(2);
const main = args[0] === "--remote-main";
if (main) args.shift();
const config = spawnSync("git", ["config", "--local", "--get", "wengu.desktopTestHost"], { cwd: root, encoding: "utf8" });
if (config.error) throw config.error;
if (config.status !== 0 && config.status !== 1) throw new Error(config.stderr);

function run(command, argv, input) {
  const result = spawnSync(command, argv, { input, stdio: [input ? "pipe" : "inherit", "inherit", "inherit"] });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (config.status === 1) {
  if (main) throw new Error("Set wengu.desktopTestHost in the local Git configuration first");
  run(process.execPath, ["scripts/build.mjs"]);
  run(process.execPath, [createRequire(import.meta.url).resolve("@playwright/test/cli"), "test", ...args]);
} else {
  const host = config.stdout.trim();
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(host)) throw new Error("Invalid wengu.desktopTestHost");
  const git = (...argv) => execFileSync("git", argv, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  const base = main ? "main" : git("rev-parse", "refs/remotes/origin/main").toString().trim();
  // Send only tracked inputs to the desktop build, including edits made before committing.
  const paths = ["apps/desktop", "apps/web", "packages/anki", "packages/core", "packages/runtime",
    "examples/visual-cards", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"];
  const untracked = !main && git("ls-files", "--others", "--exclude-standard", "--", ...paths).toString().trim();
  if (untracked) console.warn("Remote tests omit untracked files. Use git add -N to include them.\n" + untracked);
  const patch = main ? Buffer.alloc(0) : git("diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color",
    "--src-prefix=a/", "--dst-prefix=b/", base, "--", ...paths);
  const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
  console.log(`Desktop tests via ${host} (base ${base.slice(0, 10)}, ${patch.length} patch bytes)`);
  run("ssh", ["-T", "-x", "-a", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", host,
    ["sudo", "-n", "/usr/local/bin/wengu-desktop-test", base, ...args].map(quote).join(" ")], patch);
}
