// Run from any directory after pnpm install. Bundle the same TS engine the app uses.
import { readFile, writeFile, unlink } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { cell } from "./cell.mjs";
const here = (name) => new URL(name, import.meta.url);
const require = createRequire(here("../../packages/core/package.json"));
const { build } = require("esbuild");
const { unzipSync, zipSync } = require("fflate");
const temp = here("../../packages/core/.starter-" + process.pid + ".mjs");
await build({
  stdin: {
    contents: `export * from "./packages/core/src/node.ts"; export {checkArtifact} from "./packages/runtime/src/static-check.ts";`,
    resolveDir: fileURLToPath(here("../../")),
  },
  platform: "node",
  bundle: true,
  format: "esm",
  external: ["@sqlite.org/sqlite-wasm"],
  outfile: fileURLToPath(temp),
});
const { openNodeEngine, ManualClock, checkArtifact } = await import(temp.href).finally(() => unlink(temp));
const clock = new ManualClock(Date.UTC(2026, 0, 1, 12));
const engine = await openNodeEngine({ clock });
const deckId = engine.createDeck("互动图鉴 · 10 张示例卡");
const noteTypeId = engine.createStockNoteType("basic");
const cards = JSON.parse(await readFile(here("cards.json"), "utf8"));
const model = cell();
await writeFile(here("cell.glb"), model);
const works = new Map();
for (const [i, card] of cards.entries()) {
  clock.advance(1000);
  const { id } = engine.addKnowledgePoint({ deckId, noteTypeId, fields: [card.front, card.back], tags: ["互动图鉴", card.tag] });
  // Stable IDs make repeated imports safe, even after rebuilding the examples.
  engine.db.run("UPDATE knowledge_points SET guid=? WHERE id=?", ["wgAtlas" + String(i + 1).padStart(3, "0"), id]);
  if (!works.has(card.file)) {
    const html = await readFile(here(card.file + ".html"), "utf8");
    const check = checkArtifact(html);
    assert.deepEqual(check.errors, [], card.file + " " + check.errors.join(", "));
    assert.deepEqual(check.libraries, card.libraries ?? []);
    const lattice = card.file === "lattice";
    const work = await engine.saveVisualWork({
      title: card.title,
      html,
      libraries: card.libraries,
      capabilities: { preferredHeight: 540, ...card.capabilities },
      propsHint: lattice ? { target: ["corner", "center"] } : {},
      assets: lattice ? { "cell.glb": { mime: "model/gltf-binary", data: model } } : {},
    });
    const stable = "8b190b8d-a74c-498a-b842-0a7c44c400" + String(i + 1).padStart(2, "0");
    engine.db.run("UPDATE visual_works SET id=? WHERE id=?", [stable, work.workId]);
    works.set(card.file, stable);
  }
  engine.bindVisualCards(works.get(card.file), [{ kpId: id, props: card.props, groupKey: card.groupKey }]);
}
const pkg = await engine.exportWgpkg({ deckId, scope: "share", includeScheduling: false });
const files = unzipSync(new Uint8Array(await pkg.arrayBuffer()));
const bytes = zipSync(files, { level: 6, mtime: new Date(2026, 0, 1) });
const fresh = await openNodeEngine({ clock });
await fresh.importWgpkg(bytes);
await fresh.importWgpkg(bytes);
assert.equal(fresh.db.value("SELECT count(*) FROM visual_links"), 10);
assert.equal(fresh.db.value("SELECT count(*) FROM knowledge_points"), 10);
assert.equal(fresh.listVisualWorks().length, 9);
assert.equal(Object.keys(files).filter((k) => k.startsWith("blobs/")).length, 10);
await writeFile(here("starter-10.wgpkg"), bytes);
await writeFile(here("../../apps/web/public/starter-10.wgpkg"), bytes);
console.log("Verified 10 cards, 9 works and one shared GLB.", bytes.length, "bytes");
