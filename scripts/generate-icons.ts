/**
 * Renders the PWA icons from the logo, using Playwright's Chromium:
 *   node scripts/generate-icons.ts
 * Output goes to src/web/public/icons/ (committed; rerun only if the logo changes).
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const OUT = 'src/web/public/icons';
const BG = '#161b22';
const BRASS = '#d9a441';

/** The helm glyph, centred, filling `scale` of the canvas. */
const glyph = (scale: number) => `
  <g transform="translate(16 16) scale(${scale}) translate(-16 -16)">
    <circle cx="16" cy="16" r="7" stroke="${BRASS}" stroke-width="2.25" fill="none"/>
    <circle cx="16" cy="16" r="2" fill="${BRASS}"/>
    <g stroke="${BRASS}" stroke-width="2.25" stroke-linecap="round">
      <path d="M16 4.5v4.5M16 23v4.5M4.5 16H9M23 16h4.5"/>
    </g>
  </g>`;

const svg = (opts: { rounded: boolean; scale: number }) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="${opts.rounded ? 7 : 0}" fill="${BG}"/>${glyph(opts.scale)}
  </svg>`;

const ICONS = [
  // "any": rounded tile, like the favicon.
  { file: 'icon-192.png', size: 192, svg: svg({ rounded: true, scale: 0.9 }) },
  { file: 'icon-512.png', size: 512, svg: svg({ rounded: true, scale: 0.9 }) },
  // Maskable: full bleed, glyph inside the 80% safe zone; the OS picks the shape.
  { file: 'icon-maskable-512.png', size: 512, svg: svg({ rounded: false, scale: 0.68 }) },
  // iOS rounds the corners itself and dislikes transparency.
  { file: 'apple-touch-icon.png', size: 180, svg: svg({ rounded: false, scale: 0.78 }) },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const icon of ICONS) {
  await page.setViewportSize({ width: icon.size, height: icon.size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${icon.svg.replace('<svg ', `<svg width="${icon.size}" height="${icon.size}" `)}</body></html>`,
  );
  await page.screenshot({ path: `${OUT}/${icon.file}`, omitBackground: true });
  console.log(`${OUT}/${icon.file}`);
}
await browser.close();
