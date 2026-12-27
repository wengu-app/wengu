// Builds the library bundles the generator offers to components, in the runtime's LibraryBundle format
// ({ id, version, modules: { specifier: source }, styles? }):
//
//   three  copied from @wengu/runtime (packages/runtime/generated/libs/three.json, built by its build:frame script)
//   d3     bundled here: one self-contained ES module, specifier 'd3'
//   katex  bundled here: specifier 'katex', CSS with the woff2 fonts inlined as data: URLs (the frame cannot fetch)
//
// Output: generated/libs/{three,d3,katex}.json. `--if-missing` skips the build when all three exist.
//
// NOTE: d3 and katex are allowed LibraryIds in the runtime's manifest contract, but the runtime only builds three.
// They are bundled here so the generator can offer them; in the app this belongs next to the runtime's three bundle.

import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const outDir = path.join(pkgRoot, 'generated/libs');
const runtimeRoot = path.resolve(path.dirname(require.resolve('@wengu/runtime')), '..');
const runtimeThree = path.join(runtimeRoot, 'generated/libs/three.json');
const runtimeBootstrap = path.join(runtimeRoot, 'src/generated/frame-bootstrap.ts');

const targets = ['three', 'd3', 'katex'].map((id) => path.join(outDir, `${id}.json`));
if (process.argv.includes('--if-missing') && targets.every((t) => existsSync(t)) && existsSync(runtimeBootstrap)) process.exit(0);

await mkdir(outDir, { recursive: true });

// ------------------------------------------------------------------------------------------ runtime (three + bootstrap)
execFileSync(process.execPath,[path.join(runtimeRoot,'scripts/build-frame.mjs')],{cwd:runtimeRoot});
for(const id of ['three','d3','katex'])await copyFile(path.join(runtimeRoot,'generated/libs',id+'.json'),path.join(outDir,id+'.json'));
