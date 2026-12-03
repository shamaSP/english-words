// Перевірка фікстур LEARN-ігор. Зараз: Word Wheels layout_catalog_v1.
// Норма: GAME-05 Word Wheels Spec v1.0 FINAL §3–§4, §12, §16 (AC-01…AC-05), §17.
// Запуск: pnpm verify:games  → код виходу 0 (PASS) або 1 (FAIL).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROTOTYPE = 'docs/sources/originals/games/GAME-05_Word_Wheels_Prototype_v14_APPROVED.html';
const FIXTURE = 'packages/learn-runtime/fixtures/word-wheels/layout_catalog_v1.json';
// SHA-256 прототипу, зафіксований у Spec v1.0 (шапка та §18).
const SPEC_PROTOTYPE_SHA256 = 'c77f256ea3f566b593e4176b78f8d0471c62f9f12b1326cbe9551c52379f868f';

const BOARD_W = 390;
const BOARD_H = 620;
const MIN_DIAMETER = 116; // Spec §4, AC-04
const MIN_SIZE_RATIO = 0.68; // Spec §4, AC-04
const MIN_ANGLE = 52; // Spec §4: абсолютний мінімум між сусідніми напрямками контактів
const TANGENT_EPS = 0.05; // LU: кола в контакті дотикаються

const errors = [];
const fail = (msg) => errors.push(msg);

// Прототип лежить у приватному репозиторії специфікацій (ADR-0017). Без нього звірка layouts з прототипом
// пропускається (її виконує CI штабу); геометричні перевірки фікстури виконуються завжди.
const HAS_PROTOTYPE = existsSync(resolve(root, PROTOTYPE));
let protoLayouts = null;
if (HAS_PROTOTYPE) {
  const protoBuf = readFileSync(resolve(root, PROTOTYPE));
  const protoSha = createHash('sha256').update(protoBuf).digest('hex');
  if (protoSha !== SPEC_PROTOTYPE_SHA256)
    fail(`прототип: SHA-256 ${protoSha} ≠ значенню в специфікації`);
  const match = protoBuf.toString('utf8').match(/const LAYOUTS=(\[.*\]);\n/);
  if (!match) fail('прототип: не знайдено масив LAYOUTS');
  protoLayouts = match ? JSON.parse(match[1]) : [];
} else {
  console.log('SKIP звірки з прототипом — docs/sources відсутні (ADR-0017)');
}

const fixture = JSON.parse(readFileSync(resolve(root, FIXTURE), 'utf8'));
if (fixture.catalog_version !== 'layout_catalog_v1')
  fail('фікстура: catalog_version ≠ layout_catalog_v1');
if (fixture.source?.sha256 !== SPEC_PROTOTYPE_SHA256)
  fail('фікстура: source.sha256 ≠ SHA прототипу зі специфікації');
if (protoLayouts && JSON.stringify(fixture.layouts) !== JSON.stringify(protoLayouts)) {
  fail('фікстура: layouts відрізняються від LAYOUTS у прототипі v14');
}

const layouts = fixture.layouts ?? [];
if (layouts.length !== 24)
  fail(`каталог: ${layouts.length} базових розкладок, очікується 24 (BASE_LAYOUT_COUNT)`);

const angle = (from, to) =>
  ((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 360) % 360;
let globalMinAngle = Infinity;
const contactTotals = new Set();

layouts.forEach((layout, i) => {
  const tag = `layout[${i}]`;
  const { wheels, edges, statics } = layout;
  if (wheels.length !== 6) fail(`${tag}: рухомих кіл ${wheels.length}, очікується 6 (AC-01)`);

  const diameters = wheels.map((w) => w.r * 2);
  const minD = Math.min(...diameters);
  const maxD = Math.max(...diameters);
  if (minD < MIN_DIAMETER)
    fail(`${tag}: найменший діаметр ${minD.toFixed(2)} < ${MIN_DIAMETER} LU (AC-04)`);
  if (minD / maxD < MIN_SIZE_RATIO)
    fail(`${tag}: співвідношення розмірів ${(minD / maxD).toFixed(3)} < ${MIN_SIZE_RATIO} (AC-04)`);

  wheels.forEach((w, k) => {
    if (
      w.x - w.r < -TANGENT_EPS ||
      w.x + w.r > BOARD_W + TANGENT_EPS ||
      w.y - w.r < -TANGENT_EPS ||
      w.y + w.r > BOARD_H + TANGENT_EPS
    ) {
      fail(`${tag}: рухоме коло ${k} виходить за дошку ${BOARD_W}x${BOARD_H}`);
    }
  });

  const seen = new Set();
  const directions = wheels.map(() => []);
  for (const [a, b] of edges) {
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || seen.has(key) || !wheels[a] || !wheels[b]) {
      fail(`${tag}: некоректне або дубльоване ребро ${a}-${b}`);
      continue;
    }
    seen.add(key);
    const gap =
      Math.hypot(wheels[a].x - wheels[b].x, wheels[a].y - wheels[b].y) - wheels[a].r - wheels[b].r;
    if (Math.abs(gap) > TANGENT_EPS)
      fail(`${tag}: ребро ${a}-${b} не дотичне (зазор ${gap.toFixed(3)} LU)`);
    directions[a].push(angle(wheels[a], wheels[b]));
    directions[b].push(angle(wheels[b], wheels[a]));
  }
  if (edges.length < 7 || edges.length > 8)
    fail(`${tag}: moving↔moving контактів ${edges.length}, очікується 7–8`);

  if (statics.length < 2 || statics.length > 4)
    fail(`${tag}: статичних елементів ${statics.length}, очікується 2–4 (AC-03)`);
  for (const s of statics) {
    const owner = wheels[s.owner];
    if (!owner) {
      fail(`${tag}: статичний елемент з невідомим owner ${s.owner}`);
      continue;
    }
    const gap = Math.hypot(owner.x - s.x, owner.y - s.y) - owner.r - s.r;
    if (Math.abs(gap) > TANGENT_EPS)
      fail(`${tag}: статичний елемент (owner ${s.owner}) не дотичний (зазор ${gap.toFixed(3)} LU)`);
    directions[s.owner].push(angle(owner, s));
  }

  const total = edges.length + statics.length;
  contactTotals.add(total);
  if (total < 10 || total > 11) fail(`${tag}: контактів ${total}, очікується 10–11`);

  directions.forEach((ds, k) => {
    if (ds.length < 3 || ds.length > 4)
      fail(`${tag}: коло ${k} має ${ds.length} контактів, очікується 3–4 (AC-02)`);
    const sorted = [...ds].sort((p, q) => p - q);
    sorted.forEach((d, j) => {
      const next = sorted[(j + 1) % sorted.length];
      const sep = (next - d + 360) % 360;
      globalMinAngle = Math.min(globalMinAngle, sep);
      if (sep < MIN_ANGLE)
        fail(`${tag}: коло ${k}: кут між сусідніми контактами ${sep.toFixed(1)}° < ${MIN_ANGLE}°`);
    });
  });
});

if (errors.length) {
  console.error(`verify:games — FAIL (${errors.length})`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `verify:games — PASS: Word Wheels layout_catalog_v1 — ${layouts.length} розкладок, контактів ${[...contactTotals].sort().join('/')}, ` +
    `мін. кут між контактами ${globalMinAngle.toFixed(1)}°` +
    (HAS_PROTOTYPE
      ? ', SHA прототипу збігається зі специфікацією'
      : ' (звірка з прототипом — у штабі)'),
);
