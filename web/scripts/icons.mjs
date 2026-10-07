// Renders the app icons into public/icons and the iOS launch screens into public/splash with Playwright's
// Chromium: no image tooling to install. It also rewrites the splash links of index.html, so the files
// and the links never drift apart. Run after changing the glyph or the palette: node scripts/icons.mjs
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

// Mirror --bg and --ac of the dark theme in src/ui/tokens.css: the manifest colors are the dark theme too.
const BG = '#0B0D12';
const AC = '#8B9BFF';
// The flame of src/ui/icons.tsx, on its 24×24 grid.
const FLAME = 'M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.7 1.2 2.7 2.5 3-1-3 0-6 0-8z';

const webDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(webDir, 'public', 'icons');
const splashDir = join(webDir, 'public', 'splash');

// iPhone screens since 2017 in CSS points and pixel ratio (tech.md §12 v8). iOS picks the launch image
// whose media query matches the device exactly; a phone without one starts on a white screen.
const IPHONES = [
  { w: 375, h: 667, r: 2 }, // 8, SE 2nd and 3rd gen
  { w: 414, h: 736, r: 3 }, // 8 Plus
  { w: 375, h: 812, r: 3 }, // X, XS, 11 Pro, 12 mini, 13 mini
  { w: 414, h: 896, r: 2 }, // XR, 11
  { w: 414, h: 896, r: 3 }, // XS Max, 11 Pro Max
  { w: 390, h: 844, r: 3 }, // 12, 12 Pro, 13, 13 Pro, 14, 16e
  { w: 428, h: 926, r: 3 }, // 12 Pro Max, 13 Pro Max, 14 Plus
  { w: 393, h: 852, r: 3 }, // 14 Pro, 15, 15 Pro, 16
  { w: 430, h: 932, r: 3 }, // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  { w: 402, h: 874, r: 3 }, // 16 Pro, 17, 17 Pro
  { w: 420, h: 912, r: 3 }, // Air
  { w: 440, h: 956, r: 3 }, // 16 Pro Max, 17 Pro Max
];
// The flame takes this share of the shorter side, about the size of the Android launch icon.
const SPLASH_GLYPH = 0.26;

function splashSvg(width, height) {
  const size = Math.min(width, height) * SPLASH_GLYPH;
  const scale = size / 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="${BG}"/><g transform="translate(${(width - size) / 2} ${(height - size) / 2}) scale(${scale})"><path d="${FLAME}" fill="none" stroke="${AC}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
}

function splashes() {
  return IPHONES.flatMap(({ w, h, r }) =>
    ['portrait', 'landscape'].map((orientation) => {
      const [pw, ph] = orientation === 'portrait' ? [w * r, h * r] : [h * r, w * r];
      return {
        file: `splash-${pw}x${ph}.png`,
        width: pw,
        height: ph,
        // device-width and device-height stay the portrait ones in either orientation.
        media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: ${orientation})`,
      };
    }),
  );
}

const SPLASH_START = '<!-- splash:start (scripts/icons.mjs) -->';
const SPLASH_END = '<!-- splash:end -->';

async function writeSplashLinks(list) {
  const path = join(webDir, 'index.html');
  const html = await readFile(path, 'utf8');
  const from = html.indexOf(SPLASH_START);
  const to = html.indexOf(SPLASH_END);
  if (from < 0 || to < from) {
    throw new Error('index.html has no splash markers');
  }
  const links = list.map((s) => `    <link rel="apple-touch-startup-image" href="/splash/${s.file}" media="${s.media}" />`).join('\n');
  await writeFile(path, `${html.slice(0, from)}${SPLASH_START}\n${links}\n    ${html.slice(to)}`);
}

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
await rm(splashDir, { recursive: true, force: true });
await mkdir(splashDir, { recursive: true });
const launch = splashes();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const o of outputs) {
    await page.setViewportSize({ width: o.size, height: o.size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(o)}</body></html>`);
    await page.locator('svg').screenshot({ path: join(outDir, o.file), omitBackground: o.background === null });
  }
  for (const s of launch) {
    await page.setViewportSize({ width: s.width, height: s.height });
    await page.setContent(`<html><body style="margin:0">${splashSvg(s.width, s.height)}</body></html>`);
    await page.locator('svg').screenshot({ path: join(splashDir, s.file) });
  }
} finally {
  await browser.close();
}
await writeSplashLinks(launch);
await writeFile(join(outDir, 'favicon.svg'), `${svg({ size: 64, glyph: 0.7, background: BG, color: AC })}\n`);
console.log(`icons written to ${outDir}, ${launch.length} launch screens to ${splashDir}`);
