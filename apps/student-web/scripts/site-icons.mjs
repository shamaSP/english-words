// Іконки сайту й установленого застосунку з листка «Вчити» (src/art/nav-learn.svg) — та сама графіка й та сама
// композиція, що й у значка Android (D-55). Малюнок не змінюється: його лише розміщено на білому тлі.
//
//   node apps/student-web/scripts/site-icons.mjs [шлях до Chromium]
//
// Запускати лише коли змінюється сам листок; результат лежить у git (public/). SVG малює Chromium,
// бо зелений маркер накладено через mix-blend-mode.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const leaf = readFileSync(new URL('../src/art/nav-learn.svg', import.meta.url), 'utf8');
const out = (name) => new URL(`../public/${name}`, import.meta.url);
/** Межі штрихів у viewBox 100×100 (виміряно на растрі): за ними листок центрується. */
const BOX = { width: 98.4, centerX: 50.8, centerY: 47.2 };

const browser = await chromium.launch({ executablePath: process.argv[2] });
const page = await browser.newPage();

/** @param leafShare частка ширини іконки, яку займає листок. */
async function render(size, { leafShare, background = 'transparent', radius = 0 }) {
  const side = (size * leafShare * 100) / BOX.width;
  const left = size / 2 - (side * BOX.centerX) / 100;
  const top = size / 2 - (side * BOX.centerY) / 100;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>
    html, body { margin: 0; background: transparent }
    div { position: relative; width: ${size}px; height: ${size}px; overflow: hidden;
          background: ${background}; border-radius: ${radius * size}px }
    svg { position: absolute; left: ${left}px; top: ${top}px; width: ${side}px; height: ${side}px }
  </style><div>${leaf}</div>`);
  return page.screenshot({ omitBackground: true });
}

/** ICO з PNG усередині: заголовок, таблиця розмірів, далі самі файли. */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + i * 16;
    head.writeUInt8(size, at);
    head.writeUInt8(size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((x) => x.png)]);
}

const tile = { leafShare: 0.72, background: '#fff', radius: 0.21 }; // як ic_launcher.png
writeFileSync(out('icon-192.png'), await render(192, tile));
writeFileSync(out('icon-512.png'), await render(512, tile));
// Системи обрізають ці дві самі: тло на весь квадрат, листок — у безпечному колі 80 %.
writeFileSync(
  out('icon-maskable-512.png'),
  await render(512, { leafShare: 0.56, background: '#fff' }),
);
writeFileSync(
  out('apple-touch-icon.png'),
  await render(180, { leafShare: 0.72, background: '#fff' }),
);
// Вкладка браузера: біла плитка, бо на темній темі прозорий листок губиться; листок більший — іконка дрібна.
const small = [];
for (const size of [16, 32, 48]) {
  small.push({ size, png: await render(size, { ...tile, leafShare: 0.9 }) });
}
writeFileSync(out('favicon.ico'), ico(small));

await browser.close();
