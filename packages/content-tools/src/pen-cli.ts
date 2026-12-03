#!/usr/bin/env node
/**
 * Рендер pen-піктограм (DS §9A) зі специфікацій `content/pictograms/pen/<category>.ts` у
 * `content/pictograms/pen/svg/<word>.svg`. Детерміновано; `--check` лише звіряє (код 2, якщо застаріло).
 *   node --experimental-strip-types pen-cli.ts [--check] [--only food] [--preview /tmp/x.html]
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkPenSvg, renderPen, type PenLayer } from './media/pen.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const specDir = join(root, 'content/pictograms/pen');
const outDir = join(specDir, 'svg');
const { values } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    only: { type: 'string' },
    preview: { type: 'string' },
  },
});
const files = (await readdir(specDir))
  .filter((f) => f.endsWith('.ts') && (!values.only || f === `${values.only}.ts`))
  .sort();
let stale = 0;
const problems: Record<string, string[]> = {};
const rendered: [string, string, string][] = [];
for (const f of files) {
  const mod = (await import(pathToFileURL(join(specDir, f)).href)) as {
    default: Record<string, PenLayer[]>;
  };
  for (const [word, layers] of Object.entries(mod.default)) {
    const svg = renderPen(word, layers);
    const p = checkPenSvg(svg);
    if (p.length) problems[word] = p;
    rendered.push([f.replace(/\.ts$/, ''), word, svg]);
    const target = join(outDir, `${word}.svg`);
    if (values.check) {
      if ((await readFile(target, 'utf8').catch(() => null)) !== svg) {
        stale++;
        console.error(`stale: ${word}`);
      }
    } else {
      await mkdir(outDir, { recursive: true });
      await writeFile(target, svg);
    }
  }
}
if (values.preview) {
  const cells = rendered
    .map(
      ([, w, s]) =>
        `<figure><div class="b">${s}</div><div class="m">${s}${s}</div><figcaption>${w}</figcaption></figure>`,
    )
    .join('');
  await writeFile(
    values.preview,
    `<!DOCTYPE html><html><body style="margin:0;background:#fff;background-image:linear-gradient(#E6F0FF 1px,transparent 1px),linear-gradient(90deg,#E6F0FF 1px,transparent 1px);background-size:16px 16px;font:13px Inter,sans-serif;color:#1E3A8A"><div style="display:grid;grid-template-columns:repeat(5,190px);gap:8px;padding:10px">${cells}</div><style>figure{margin:0;text-align:center}.b svg{width:150px;height:150px}.m svg{width:44px;height:44px;margin:0 4px}</style></body></html>`,
  );
}
console.log(JSON.stringify({ rendered: rendered.length, problems, stale }));
if (Object.keys(problems).length) process.exitCode = 2;
if (stale) process.exit(2);
