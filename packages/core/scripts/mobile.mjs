import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

if (!process.argv[2]) throw new Error("Pass the output directory");
await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["src/mobile/index.ts"],
  outfile: resolve(process.argv[2], "wengu.js"),
  bundle: true, format: "iife", globalName: "Wengu", target: "es2020",
  minify: true, legalComments: "inline",
  // The mobile session operates on native SQLite. APKG I/O is not exposed.
  plugins: [{
    name: "native-sqlite",
    setup(build) {
      build.onResolve({ filter: /^sql\.js$/ }, () => ({ path: "sql.js", namespace: "native" }));
      build.onLoad({ filter: /.*/, namespace: "native" }, () => ({
        contents: 'export default function unavailable() { throw Error("APKG requires a file adapter"); }',
      }));
    },
  }],
});
