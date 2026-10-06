// Renders the app icons into public/icons with Playwright's Chromium: no image tooling to install.
// Run after changing the glyph or the palette: node scripts/icons.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

// Mirror --bg and --ac of the dark theme in src/ui/tokens.css: the manifest colors are the dark theme too.
const BG = '#0B0D12';
const AC = '#8B9BFF';
// The flame of src/ui/icons.tsx, on its 24×24 grid.
const FLAME = 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.7 1.2 2.7 2.5 3-1-3 0-6 0-8z';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

/** glyph is the share of the canvas the 24 unit grid takes; a maskable icon keeps it inside the 80% safe zone. */
function svg({ size, glyph, background, color }) {
  const scale = (size * glyph) / 24;
  const offset = (size - size * glyph) / 2;
  const bg = background === null ? '' : `<rect width="${size}" height="${size}" fill="${background}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}<g transform="translate(${offset} ${offset}) scale(${scale})"><path d="${FLAME}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}

const outputs = [
  { file: 'icon-192.png', size: 192, glyph: 0.8, background: BG, color: AC },
  { file: 'icon-512.png', size: 512, glyph: 0.8, background: BG, color: AC },
  { file: 'icon-maskable-512.png', size: 512, glyph: 0.62, background: BG, color: AC },
  { file: 'apple-touch-icon.png', size: 180, glyph: 0.78, background: BG, color: AC },
  // Android draws the notification badge as a white silhouette, so it is monochrome on transparent.
  { file: 'badge-96.png', size: 96, glyph: 0.8, background: null, color: '#FFFFFF' },
];

await mkdir(outDir, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const o of outputs) {
    await page.setViewportSize({ width: o.size, height: o.size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(o)}</body></html>`);
    await page.locator('svg').screenshot({ path: join(outDir, o.file), omitBackground: o.background === null });
  }
} finally {
  await browser.close();
}
await writeFile(join(outDir, 'favicon.svg'), `${svg({ size: 64, glyph: 0.7, background: BG, color: AC })}\n`);
console.log(`icons written to ${outDir}`);
