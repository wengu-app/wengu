// Run with node build-molecule.cjs after editing molecule.js.
const path = require('node:path');
const {buildSync} = require('../web/node_modules/esbuild');
const three = path.resolve(__dirname, '../../packages/runtime/node_modules/three');
buildSync({
  absWorkingDir: __dirname, entryPoints: ['molecule.js'], bundle: true, minify: true,
  alias: {three: path.join(three, 'build/three.module.js')},
  banner: {js: '/*! Three.js — see three-LICENSE.txt */'},
  outfile: 'public/molecule.min.js'
});
require('node:fs').copyFileSync(path.join(three, 'LICENSE'), path.join(__dirname, 'public/three-LICENSE.txt'));
