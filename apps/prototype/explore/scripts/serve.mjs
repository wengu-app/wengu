#!/usr/bin/env node
/**
 * Local preview of the exploration prototype. The pages link ../../web/src/styles/app.css, so this serves only this
 * folder and the app's style sheets, on 127.0.0.1. The rest of the repository (including .env files) stays private.
 *   node apps/prototype/explore/scripts/serve.mjs [port=8000]
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const port = Number(process.argv[2] ?? 8000);
const HOME = "/apps/prototype/explore/";
const MOUNTS = [
  [HOME, resolve(repo, "apps/prototype/explore")],
  ["/apps/web/src/styles/", resolve(repo, "apps/web/src/styles")],
];
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".md": "text/markdown; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};

const server = createServer(async (req, res) => {
  let path;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    return res.writeHead(400).end();
  }
  if (path === "/" || path === HOME.slice(0, -1)) return res.writeHead(302, { location: HOME }).end();
  const mount = MOUNTS.find(([prefix]) => path.startsWith(prefix));
  if (!mount) return res.writeHead(404).end();
  const [prefix, dir] = mount;
  let file = resolve(dir, path.slice(prefix.length));
  if (file !== dir && !file.startsWith(dir + sep)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
    const body = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});

server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Try another: node apps/prototype/explore/scripts/serve.mjs ${port + 1}` : e.message);
  process.exit(1);
});
server.listen(port, "127.0.0.1", () => console.log(`Wengu prototype: http://127.0.0.1:${port}${HOME}`));
