#!/usr/bin/env node
/**
 * Generates the desktop app icons from the iOS Icon Composer Default export into resources/:
 *   icons/<n>x<n>.png  Linux (and the window icon), 16…1024
 *   icon.png           1024, full bleed squircle (electron-builder's generic icon)
 *   icon.ico           Windows (PNG-compressed entries 16…256)
 *   icon.icns          macOS (Apple's icon grid: 824 px continuous squircle + shadow on 1024 px canvas, 16…1024)
 *
 * Run corepack pnpm icons after updating design/Wengu-W/Exports/Default.png.
 */
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "resources");
mkdirSync(path.join(out, "icons"), { recursive: true });

const source = readFileSync(path.join(root, "../../design/Wengu-W/Exports/Default.png"));
const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage();

async function render(mac) {
  const images = await page.evaluate(async ({ data, mac }) => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    if (image.width !== 1024 || image.height !== 1024) throw new Error("Expected a 1024px Icon Composer export");

    // Convert the Display P3 artwork to sRGB and keep the original transparent corners.
    const master = document.createElement("canvas");
    master.width = master.height = 1024;
    const ctx = master.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    if (mac) {
      ctx.shadowColor = "rgba(38,16,8,0.24)";
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 16;
      ctx.drawImage(image, 100, 100, 824, 824);
    } else {
      ctx.drawImage(image, 0, 0);
    }

    const result = {};
    for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(master, 0, 0, size, size);
      result[size] = canvas.toDataURL().split(",")[1];
    }
    return result;
  }, { data: source.toString("base64"), mac });
  return Object.fromEntries(Object.entries(images).map(([size, data]) => [size, Buffer.from(data, "base64")]));
}

const full = await render(false);
const mac = await render(true);
await browser.close();
for (const s of Object.keys(full)) {
  writeFileSync(path.join(out, "icons", `${s}x${s}.png`), full[s]);
}
writeFileSync(path.join(out, "icon.png"), full[1024]);

// ICO: header + directory + PNG payloads.
{
  const entries = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach((s, i) => {
    const png = full[s];
    const o = 6 + 16 * i;
    header.writeUInt8(s >= 256 ? 0 : s, o);
    header.writeUInt8(s >= 256 ? 0 : s, o + 1);
    header.writeUInt8(0, o + 2);
    header.writeUInt8(0, o + 3);
    header.writeUInt16LE(1, o + 4);
    header.writeUInt16LE(32, o + 6);
    header.writeUInt32LE(png.length, o + 8);
    header.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  writeFileSync(path.join(out, "icon.ico"), Buffer.concat([header, ...entries.map((s) => full[s])]));
}

// ICNS: PNG-encoded entries.
{
  writeFileSync(path.join(out, "icon-mac.png"), mac[1024]);
  const types = [
    ["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024],
    ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512],
  ];
  const chunks = types.map(([type, s]) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, "ascii");
    h.writeUInt32BE(8 + mac[s].length, 4);
    return Buffer.concat([h, mac[s]]);
  });
  const body = Buffer.concat(chunks);
  const h = Buffer.alloc(8);
  h.write("icns", 0, "ascii");
  h.writeUInt32BE(8 + body.length, 4);
  writeFileSync(path.join(out, "icon.icns"), Buffer.concat([h, body]));
}

console.log(`icons written to ${out}`);
