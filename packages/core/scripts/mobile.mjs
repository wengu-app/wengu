import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

import "../../runtime/scripts/build-frame.mjs";

if (!process.argv[2]) throw new Error("Pass the output directory");
await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["src/mobile/index.ts"],
  outfile: resolve(process.argv[2], "wengu.js"),
  bundle: true, format: "iife", globalName: "Wengu", target: "es2020",
  minify: true, legalComments: "inline",
  alias: { "sql.js": fileURLToPath(new URL("../src/mobile/archive.ts", import.meta.url)) },
});

// Reuse the Web renderer, MathJax and isolated component runtime. Only the
// native shell replaces the base64 placeholder, never with arbitrary HTML.
const web = fileURLToPath(new URL("../../../apps/web", import.meta.url));
const runtime = fileURLToPath(new URL("../../runtime", import.meta.url));
const inline = async (entry, define = {}) => (await build({
  absWorkingDir: web, entryPoints: [entry], write: false,
  bundle: true, minify: true, format: "iife", target: "es2020", define, legalComments: "inline",
})).outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src blob:; connect-src wengu-blob: https://localhost; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob: data:; img-src blob: data:; font-src blob: data:; media-src blob: data:";
const header = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}">`;
const script = await inline("src/frame/device.ts", {
  CARD_DATA: JSON.stringify("__WENGU_DATA__"),
  CARD_FRAME: JSON.stringify(header + "<body><script>" + await inline("src/frame/frame.ts") + "</script>"),
  VISUAL_FRAME: JSON.stringify(await readFile(resolve(runtime,"generated/sandbox.html"),"utf8")),
  VISUAL_LIBS: JSON.stringify(await Promise.all(["three","d3","katex"].map(async id=>JSON.parse(await readFile(resolve(runtime,"generated/libs/"+id+".json"),"utf8"))))),
  MATH_JAX: JSON.stringify(await readFile(resolve(web, "node_modules/mathjax/es5/tex-svg-full.js"), "utf8")),
});
await writeFile(resolve(process.argv[2], "viewer.html"), header + `<style>
html,body{width:100%;height:100%;border:0;margin:0;overflow:hidden}
main{position:fixed;inset:0 0 42px;overflow:auto}
iframe{display:block;width:100%;height:100%;border:0;margin:0}
button{position:fixed;bottom:0;left:0;width:100%;height:42px;border:0;background:none;color:#9b674b}
</style><body data-mode="__MODE__" data-audio="__AUDIO__"><main></main><button></button><script>${script}</script>`);
