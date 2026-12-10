// Regenerates desktop/assets/icon.png (256 px) and icon.ico (16-256 px, PNG entries) from icon.svg.
// Run: node desktop/tools/make-icon.mjs   (needs Playwright + Chromium; outputs are committed, so the
// normal build does not need this).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

/** ICO container with PNG-compressed images (supported by Windows Vista and later). */
function buildIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type 1 = icon
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2); // palette
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bpp
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...images.map((i) => i.png)]);
}

const svg = readFileSync(path.join(ASSETS, 'icon.svg'), 'utf8');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const images = [];
  for (const size of SIZES) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${
      svg.replace('width="256" height="256"', `width="${size}" height="${size}"`)}</body></html>`);
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    images.push({ size, png });
  }
  writeFileSync(path.join(ASSETS, 'icon.png'), images.at(-1).png);
  writeFileSync(path.join(ASSETS, 'icon.ico'), buildIco(images));
  console.log(`icon.png + icon.ico (${SIZES.join(', ')} px) written to ${ASSETS}`);
} finally {
  await browser.close();
}
