import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { build as esbuild } from "esbuild";
import { execFileSync } from "node:child_process";

import { createHash } from "node:crypto";
import { copyFile, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { FRAME_CSP, HOST_CSP } from "./src/frame/csp.ts";

const root = path.dirname(fileURLToPath(import.meta.url));
const FRAME_ENTRY = path.join(root, "src/frame/frame.ts");
const FRAME_FILE = "card-frame.html";
const RUNTIME_ROOT = path.resolve(root, "../../packages/runtime");
const VISUAL_SANDBOX_HTML = path.join(RUNTIME_ROOT, "generated/sandbox.html");
const visualLib = (id:string)=>path.join(RUNTIME_ROOT, "generated/libs/"+id+".json");
let built=false;
const VISUAL_BUILD_SCRIPT = path.join(RUNTIME_ROOT, "scripts/build-frame.mjs");

function ensureRuntimeArtifacts(): void {
  if(built)return;
  built=true;
  execFileSync(process.execPath, [VISUAL_BUILD_SCRIPT], { cwd: RUNTIME_ROOT, stdio: "inherit" });
}

/**
 * The card frame document: a static HTML page with its own strict CSP and the frame script inlined.
 * It is loaded by URL into `<iframe sandbox="allow-scripts">` (opaque origin). A URL-loaded document does not inherit
 * the app page's CSP (a srcdoc frame would), so the app can keep `script-src 'self'` while deck templates get the
 * inline scripts they need, inside the sandbox only.
 */
async function frameHtml(minify: boolean): Promise<string> {
  const out = await esbuild({
    entryPoints: [FRAME_ENTRY],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "chrome110",
    minify,
    legalComments: "none",
  });
  const js = out.outputFiles[0]!.text.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>${js}</script>
</head><body></body></html>
`;
}

function cardFrame(): Plugin {
  let minify = false;
  return {
    name: "wengu-card-frame",
    configResolved(c) {
      minify = c.command === "build";
    },
    configureServer(server) {
      server.watcher.add(path.join(root, "src/frame"));
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.split("?")[0]!.endsWith("/" + FRAME_FILE)) return next();
        try {
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.setHeader("cache-control", "no-store");
          res.end(await frameHtml(false));
        } catch (e) {
          next(e);
        }
      });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: FRAME_FILE, source: await frameHtml(minify) });
    },
  };
}

/** Serves and bundles @wengu/runtime's isolated sandbox document and prebuilt offline libraries. */
function visualFrame(): Plugin {
  return {
    name: "wengu-visual-frame",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const cleanUrl = req.url?.split("?")[0];
        if (!cleanUrl) return next();
        try {
          if (cleanUrl.endsWith("/visual-frame.html")) {
            ensureRuntimeArtifacts();
            res.setHeader("content-type", "text/html; charset=utf-8");
            res.setHeader("cache-control", "no-store");
            res.end(await readFile(VISUAL_SANDBOX_HTML, "utf8"));
            return;
          }
          const lib=cleanUrl.match(/\/visual-libs\/(three|d3|katex)\.json$/);
          if(lib){
            ensureRuntimeArtifacts();
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.setHeader("cache-control", "no-store");
            res.end(await readFile(visualLib(lib[1]!), "utf8"));
            return;
          }
        } catch (e) {
          next(e);
          return;
        }
        next();
      });
    },
    async generateBundle() {
      ensureRuntimeArtifacts();
      this.emitFile({ type: "asset", fileName: "visual-frame.html", source: await readFile(VISUAL_SANDBOX_HTML, "utf8") });
      for(const id of ["three","d3","katex"]) this.emitFile({type:"asset",fileName:"visual-libs/"+id+".json",source:await readFile(visualLib(id))});
    },
  };
}

/** The app page's CSP, in the built index.html only (the dev server needs inline scripts for React refresh). */
function hostCsp(): Plugin {
  return {
    name: "wengu-host-csp",
    transformIndexHtml: {
      order: "pre",
      handler(_html,ctx) {
        return [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: ctx.server?"frame-src 'self'":HOST_CSP }, injectTo: "head-prepend" }];
      },
    },
  };
}

function offline(): Plugin {
  return {
    name: "wengu-offline",
    apply: "build",
    async writeBundle(options) {
      const dir = options.dir!;
      for (const size of [256, 512]) {
        await copyFile(path.join(root, `../desktop/resources/icons/${size}x${size}.png`), path.join(dir, `icon-${size}.png`));
      }
      const files: string[] = [];
      const hash = createHash("sha256");
      for (const f of (await readdir(dir, { recursive: true, withFileTypes: true })).filter(f => f.isFile())) {
        const file = path.join(f.parentPath, f.name);
        const rel = path.relative(dir, file).split(path.sep).join("/");
        if (rel === "sw.js") continue;
        files.push(rel === "index.html" ? "./" : rel);
        hash.update(rel).update(await readFile(file));
      }
      const script = await readFile(path.join(root, "scripts/offline.js"), "utf8");
      const version = hash.update(script).digest("hex").slice(0, 16);
      await writeFile(path.join(dir, "sw.js"), `const PREFIX = "wengu:" + self.registration.scope + ":", CACHE = PREFIX + "${version}", FILES = ${JSON.stringify(files)};\n${script}`);
    },
  };
}

export default defineConfig({
  // Relative asset URLs: the build works from any directory and from a custom scheme (Electron).
  base: "./",
  plugins: [react(), cardFrame(), visualFrame(), hostCsp(), offline()],
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  worker: {
    format: "es",
    // Only the chat worker gets a policy permitting external API connections.
    rolldownOptions: { output: {
      entryFileNames: chunk => chunk.name === "reviewApi.worker" ? "chat/[name]-[hash].js" : "assets/[name]-[hash].js",
    } },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  preview: { host: "127.0.0.1", port: 5176, strictPort: true },
  build: {
    target: "chrome110",
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
  },
});
