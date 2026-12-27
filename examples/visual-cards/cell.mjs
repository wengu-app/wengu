// Original body-centred cubic unit cell. One UV sphere mesh, nine instances.
// glTF 2.0 uses little-endian data and four-byte aligned chunk boundaries.
export function cell() {
  const vertices = [],
    indices = [],
    nodes = [];
  const rows = 24,
    columns = 32;
  for (let j = 0; j <= rows; j++) {
    const v = (Math.PI * j) / rows;
    for (let i = 0; i <= columns; i++) {
      const u = (2 * Math.PI * i) / columns;
      vertices.push(Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u));
      const a = j * (columns + 1) + i,
        b = a + columns + 1;
      if (i < columns && j < rows) {
        if (j > 0) indices.push(a, a + 1, b);
        if (j < rows - 1) indices.push(b, a + 1, b + 1);
      }
    }
  }
  function atom(name, translation) {
    nodes.push({ mesh: 0, name, translation, scale: [0.29, 0.29, 0.29] });
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) atom("corner" + nodes.length, [x, y, z]);
  atom("center", [0, 0, 0]);
  const xyz = Buffer.from(new Float32Array(vertices).buffer);
  const bin = Buffer.concat([xyz, Buffer.from(new Uint16Array(indices).buffer)]);
  const json = JSON.stringify({
    asset: { version: "2.0", generator: "Wengu · cell.mjs" },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteLength: xyz.length, target: 34962 },
      { buffer: 0, byteOffset: xyz.length, byteLength: bin.length - xyz.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices.length / 3, type: "VEC3", min: [-1, -1, -1], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5123, count: indices.length, type: "SCALAR" },
    ],
  });
  const doc = Buffer.from(json + " ".repeat((4 - (Buffer.byteLength(json) % 4)) % 4));
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    words(0x46546c67, 2, 28 + doc.length + bin.length, doc.length, 0x4e4f534a),
    doc,
    words(bin.length, 0x004e4942),
    bin,
  ]);
}
