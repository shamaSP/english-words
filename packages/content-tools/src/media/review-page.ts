/**
 * Крок 9 — черга перегляду слів і медіа (Dictionary Data Spec v1.0 §8, §9 крок 9, §13; ТЗ v1.2 §24.2, §24.5).
 * Самодостатня HTML-сторінка: одна картка на item — саме слово (переклад, пояснення, прийнятні відповіді:
 * «добре / виправити / прибрати» з полями правки), піктограма, аудіо en-GB / en-US / uk-UA з кнопками «добре / погано». Bulk approve немає (§13). Рішення зберігаються в базі артефакту
 * (якщо сторінку опубліковано з db) і в localStorage; експорт — «Копіювати JSON» (`media-review-v1`), який pipeline
 * застосовує окремим кроком. Сторінка нічого не пише в БД продукту.
 */
import type { MediaItem, MediaReport } from './media-report.ts';
import type { PictogramMatch } from './pictograms.ts';

export interface ReviewItem {
  readonly key: string;
  readonly en: string;
  readonly uk: string;
  readonly gloss: string;
  readonly categories: readonly string[];
  readonly image_mode: string;
  /** Прийнятні відповіді українською (ТЗ §24.2: AI — лише чернетка, людина затверджує). */
  readonly answers_uk: readonly string[];
  readonly answers_en: readonly string[];
  readonly group: string;
}

export interface MediaReviewInput {
  readonly batch_id: string;
  readonly items: readonly ReviewItem[];
  readonly categoryNames: Readonly<Record<string, string>>;
  readonly matches: readonly PictogramMatch[];
  readonly media: readonly MediaItem[];
  readonly report: MediaReport;
  /** icon name → нормалізований SVG */
  readonly svgs: Readonly<Record<string, string>>;
  /** object_key → data URL */
  readonly audio: Readonly<Record<string, string>>;
}

export function buildMediaReviewPage(input: MediaReviewInput): string {
  const matchBy = new Map(input.matches.map((m) => [m.key, m]));
  const mediaBy = new Map(input.media.map((m) => [m.key, m]));
  const audioIds: Record<string, number> = {};
  const audioList: string[] = [];
  const aid = (k: string | null) => {
    if (!k || !input.audio[k]) return -1;
    if (!(k in audioIds)) {
      audioIds[k] = audioList.length;
      audioList.push(input.audio[k]!);
    }
    return audioIds[k]!;
  };
  const items = input.items.map((it) => {
    const m = matchBy.get(it.key);
    const md = mediaBy.get(it.key);
    return {
      k: it.key,
      en: it.en,
      uk: it.uk,
      gloss: it.gloss,
      cats: it.categories,
      mode: it.image_mode,
      auk: it.answers_uk,
      aen: it.answers_en,
      grp: it.group,
      ps: m?.status ?? 'missing_custom_required',
      p: m?.primary ?? null,
      pc: m?.confidence ?? null,
      cand: (m?.candidates ?? [])
        .map((c) => c.icon)
        .filter((c) => c !== m?.primary)
        .slice(0, 5),
      au: Object.entries(md?.audio ?? {}).map(([loc, a]) => ({
        loc,
        i: aid(a.object_key),
        st: a.status,
        note: a.note ?? '',
      })),
      w: (md?.warnings ?? []).filter(
        (x) => !x.startsWith('missing_pictogram') && !x.startsWith('ambiguous'),
      ),
    };
  });
  const payload = JSON.stringify({
    batch: input.batch_id,
    items,
    svgs: input.svgs,
    cats: input.categoryNames,
    coverage: input.report.categories,
  }).replace(/</g, '\\u003c');
  const audioPayload = JSON.stringify(audioList);

  return `<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Перегляд слів і медіа — ${input.batch_id}</title>
<style>
:root{--ink:#1f3a93;--ink-soft:#5b6fb3;--paper:#fdfdfb;--grid:#dfe8f7;--text:#1b1d24;--muted:#5d6373;--ok:#1f7a4d;--bad:#b3261e;--warn:#8a5a00;--line:#c9d4ea}
*{box-sizing:border-box}
body{margin:0;font:15px/1.45 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--text);background:var(--paper);
background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);background-size:24px 24px}
header{position:sticky;top:0;z-index:5;background:rgba(253,253,251,.97);border-bottom:2px solid var(--ink);padding:10px 16px}
h1{font-size:17px;margin:0 0 6px;color:var(--ink)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.bar select,.bar input,.bar button{font:inherit;padding:6px 10px;border:1.5px solid var(--ink-soft);border-radius:8px;background:#fff;color:var(--text);min-height:36px}
.bar button{cursor:pointer;color:var(--ink);font-weight:600}
.progress{font-weight:600;color:var(--ink)}
.meta{font-size:12.5px;color:var(--muted)}
.help{max-width:980px;margin:12px auto 0;padding:0 16px;font-size:13.5px;color:var(--muted)}
main{max-width:980px;margin:0 auto;padding:12px 16px 80px;display:grid;gap:12px}
.card{background:#fff;border:2px solid var(--line);border-radius:14px;padding:12px 14px;display:grid;grid-template-columns:120px 1fr;gap:14px}
.card.done{border-color:var(--ok)}.card.issue{border-color:var(--warn)}
.pic{width:120px;height:96px;border:2px solid var(--ink);border-radius:10px;display:grid;place-items:center;color:var(--ink);background:#fff}
.pic svg{width:58px;height:58px}.pic .none{font-size:12px;color:var(--muted);text-align:center;padding:6px}
.alts{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.alt{width:36px;height:36px;border:1.5px solid var(--line);border-radius:8px;display:grid;place-items:center;color:var(--ink);background:#fff;cursor:pointer;padding:0;font-size:10.5px}
.alt svg{width:22px;height:22px}.alt[aria-pressed=true]{border:2.5px solid var(--ink);background:#eef2fc}
.en{font-size:22px;font-weight:700}.uk{font-size:16px;margin-left:8px}
.tag{display:inline-block;font-size:12px;border:1px solid var(--line);border-radius:999px;padding:1px 8px;margin:2px 4px 0 0;background:#fff}
.tag.st{border-color:var(--warn);color:var(--warn)}
.ans{font-size:13px;color:var(--muted);margin-top:4px}.ans b{color:var(--text);font-weight:600}
.seg button[data-v=edit][aria-pressed=true]{background:var(--warn);border-color:var(--warn);color:#fff}
.seg button[data-v=reject][aria-pressed=true]{background:var(--bad);border-color:var(--bad);color:#fff}
.edit{display:grid;gap:6px;margin-top:6px;padding:8px;border:1.5px dashed var(--warn);border-radius:10px}
.edit label{display:grid;gap:2px;font-size:12.5px;color:var(--muted)}
.edit input{font:inherit;padding:6px 8px;border:1.5px solid var(--line);border-radius:8px}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
.row b{font-size:13px;min-width:70px;color:var(--muted);font-weight:600}
.seg button{font:inherit;font-weight:600;padding:6px 12px;min-height:36px;border-radius:9px;border:2px solid var(--ink);background:#fff;color:var(--ink);cursor:pointer}
.seg button[data-v=ok][aria-pressed=true]{background:var(--ok);border-color:var(--ok);color:#fff}
.seg button[data-v=bad][aria-pressed=true]{background:var(--bad);border-color:var(--bad);color:#fff}
.play{font:inherit;font-weight:600;padding:6px 12px;min-height:36px;border-radius:9px;border:1.5px solid var(--ink-soft);background:#fff;color:var(--ink);cursor:pointer}
.note{font-size:12.5px;color:var(--warn)}
input.cm{font:inherit;padding:6px 8px;border:1.5px solid var(--line);border-radius:8px;flex:1;min-width:180px}
textarea{width:100%;font:12px ui-monospace,monospace}
@media (max-width:600px){header{position:static}.card{grid-template-columns:1fr}.pic{width:100%}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<header>
  <h1>Перегляд слів, піктограм і озвучки — ${input.batch_id}</h1>
  <div class="bar">
    <select id="fCat" aria-label="Категорія"><option value="">Усі категорії</option></select>
    <select id="fState" aria-label="Фільтр">
      <option value="">Усі</option><option value="todo">Без рішення</option><option value="wtodo">Слово не перевірено</option><option value="wedit">Слово: виправити / прибрати</option><option value="pic">Картинку треба обрати</option>
      <option value="nopic">Без піктограми</option><option value="bad">З позначкою «погано»</option>
    </select>
    <span class="progress" id="progress"></span>
    <button id="copy">Копіювати рішення (JSON)</button>
    <span class="meta" id="sync" role="status"></span>
  </div>
</header>
<p class="help">Для кожного слова: перевірте <b>саме слово</b> — переклад, пояснення й інші відповіді, які теж зараховуються як правильні
(«Добре», «Виправити» — з’являться поля для правки, або «Прибрати» з пакета); потім картинку й озвучку («добре» / «погано»).
Озвучку згенеровано ШІ (Google Gemini). Нічого не публікується, доки ви не схвалите. Рішення зберігаються автоматично.</p>
<section class="help" id="coverage"></section>
<main id="list"></main>
<script>
const DATA = ${payload};
const AUDIO = ${audioPayload};
const STORE = 'ew-media-review-pen-' + DATA.batch;
let state = { items: {} };
try { state = JSON.parse(localStorage.getItem(STORE) || 'null') || state; } catch (e) {}
state.items ??= {};
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dec = (k) => (state.items[k] ??= {});
let dbRef = null, writing = false, dirty = false, timer = null;
const sync = (t) => { $('#sync').textContent = t; };
async function persist() {
  if (!dbRef) return;
  if (writing) { dirty = true; return; }
  writing = true; dirty = false; sync('Зберігаю…');
  try { await dbRef.set({ state: JSON.parse(JSON.stringify(state)), updated_at: new Date().toISOString() }); sync('Збережено'); }
  catch (e) { sync('Не вдалося зберегти на сервері — рішення лишаються в цьому браузері'); }
  writing = false;
  if (dirty) persist();
}
function save(full) {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {}
  if (dbRef) { clearTimeout(timer); timer = setTimeout(persist, 600); }
  full ? render() : progress();
}
(async () => {
  if (!window.claude || typeof window.claude.use !== 'function') return;
  const db = await window.claude.use('db');
  if (!db) return;
  const ref = db.doc('review/pen-' + DATA.batch.replace(/[^A-Za-z0-9_.~:@+-]/g, '_'));
  sync('Завантажую…');
  const t = setTimeout(() => sync('Сервер не відповідає — рішення поки лише в цьому браузері'), 10000);
  try {
    const snap = await ref.get();
    clearTimeout(t);
    if (snap.exists && snap.data()?.state) state = JSON.parse(JSON.stringify(snap.data().state));
    state.items ??= {};
    dbRef = ref; sync(snap.exists ? 'Збережено' : 'Рішення зберігатимуться автоматично');
    render();
  } catch (e) { clearTimeout(t); sync('Сховище недоступне — рішення лише в цьому браузері'); }
})();

for (const [slug, name] of Object.entries(DATA.cats)) $('#fCat').insertAdjacentHTML('beforeend', '<option value="' + slug + '">' + esc(name) + '</option>');
$('#coverage').innerHTML = '<b>Блоків по 5 з картинкою й озвучкою (потрібно ≥ 3):</b> ' + Object.entries(DATA.coverage)
  .map(([s, c]) => '<span class="tag' + (c.launchable_with_media ? '' : ' st') + '">' + esc(DATA.cats[s] || s) + ': ' + c.blocks_with_image_and_audio + '</span>').join('');
const LOC = { 'en-GB': 'EN (брит.)', 'en-US': 'EN (амер.)', 'uk-UA': 'Українською' };
const pic = (it) => { const d = dec(it.k); return d.pic !== undefined ? d.pic : it.p; };
const decided = (it) => { const d = dec(it.k); return !!d.word && d.picOk !== undefined && it.au.every((a) => d['a_' + a.loc]); };
const hasBad = (it) => { const d = dec(it.k); return d.word === 'edit' || d.word === 'reject' || d.picOk === false || it.au.some((a) => d['a_' + a.loc] === 'bad'); };
const wseg = (val) => '<span class="seg"><button data-f="word" data-v="ok" aria-pressed="' + (val === 'ok') + '">Добре</button> <button data-f="word" data-v="edit" aria-pressed="' + (val === 'edit') + '">Виправити</button> <button data-f="word" data-v="reject" aria-pressed="' + (val === 'reject') + '">Прибрати</button></span>';
const editBox = (it, d) => d.word !== 'edit' ? '' : '<div class="edit">'
  + '<label>Переклад (основний)<input data-e="uk" value="' + esc(d.e_uk ?? it.uk) + '"></label>'
  + '<label>Пояснення<input data-e="gloss" value="' + esc(d.e_gloss ?? it.gloss) + '"></label>'
  + '<label>Відповіді українською, що теж правильні (через кому)<input data-e="auk" value="' + esc(d.e_auk ?? it.auk.join(', ')) + '"></label>'
  + '<label>Англійські відповіді (через кому)<input data-e="aen" value="' + esc(d.e_aen ?? it.aen.join(', ')) + '"></label></div>';
function card(it) {
  const d = dec(it.k), cur = pic(it), noImg = it.mode === 'none';
  const opts = [...new Set([it.p, ...it.cand].filter(Boolean))];
  const big = cur ? (DATA.svgs[cur] || '') : '<div class="none">' + (noImg ? 'без картинки (image_mode = none)' : it.ps === 'missing_custom_required' ? 'Піктограми ще немає' : 'Оберіть картинку нижче') + '</div>';
  const alts = noImg ? '' : opts.map((n) => '<button class="alt" data-pic="' + esc(n) + '" aria-pressed="' + (n === cur) + '" title="' + esc(n) + '" aria-label="' + esc(n) + '">' + (DATA.svgs[n] || '') + '</button>').join('')
    + '<button class="alt" data-pic="" aria-pressed="' + (cur === null) + '" title="Немає підходящої — потрібна власна">немає</button>';
  const seg = (field, val) => '<span class="seg"><button data-f="' + field + '" data-v="ok" aria-pressed="' + (val === 'ok' || val === true) + '">Добре</button> <button data-f="' + field + '" data-v="bad" aria-pressed="' + (val === 'bad' || val === false) + '">Погано</button></span>';
  const audio = it.au.map((a) => '<div class="row"><b>' + LOC[a.loc] + '</b><button class="play" data-i="' + a.i + '"' + (a.i < 0 ? ' disabled' : '') + '>▶ Слухати</button>' + seg('a_' + a.loc, d['a_' + a.loc]) + (a.note ? '<span class="note">' + esc(a.note) + '</span>' : '') + '</div>').join('');
  const cls = hasBad(it) ? 'issue' : decided(it) ? 'done' : '';
  return '<article class="card ' + cls + '" data-k="' + esc(it.k) + '"><div><div class="pic" role="img" aria-label="' + esc(cur || 'немає картинки') + '">' + big + '</div><div class="alts">' + alts + '</div></div>'
    + '<div><span class="en">' + esc(it.en) + '</span><span class="uk">' + esc(it.uk) + '</span><div class="meta">' + esc(it.gloss) + '</div>'
    + it.cats.map((c) => '<span class="tag">' + esc(DATA.cats[c] || c) + '</span>').join('') + (it.pc === 'medium' ? '<span class="tag st">картинка: перевірте</span>' : '')
    + it.w.map((w) => '<span class="tag st">' + esc(w) + '</span>').join('')
    + '<div class="ans"><b>Зараховується (укр.):</b> ' + esc(it.auk.join(', ')) + ' · <b>англ.:</b> ' + esc(it.aen.join(', ')) + '</div>'
    + '<div class="row"><b>Слово</b>' + wseg(d.word) + '</div>' + editBox(it, d)
    + '<div class="row"><b>Картинка</b>' + seg('picOk', d.picOk) + '</div>' + audio
    + '<div class="row"><input class="cm" data-c="1" placeholder="Коментар (необов\\'язково)" value="' + esc(d.comment || '') + '"></div></div></article>';
}
function visible(it) {
  const cat = $('#fCat').value, st = $('#fState').value;
  if (cat && !it.cats.includes(cat)) return false;
  if (st === 'todo') return !decided(it);
  if (st === 'wtodo') return !dec(it.k).word;
  if (st === 'wedit') return dec(it.k).word === 'edit' || dec(it.k).word === 'reject';
  if (st === 'pic') return it.ps === 'ambiguous' || it.pc === 'medium';
  if (st === 'nopic') return it.ps === 'missing_custom_required';
  if (st === 'bad') return hasBad(it);
  return true;
}
function progress() { $('#progress').textContent = 'Готово: ' + DATA.items.filter(decided).length + ' / ' + DATA.items.length; }
function render() {
  const y = window.scrollY;
  $('#list').innerHTML = DATA.items.filter(visible).map(card).join('') || '<p>Немає слів за цим фільтром.</p>';
  window.scrollTo(0, y); progress();
}
function rerenderCard(k) {
  const it = DATA.items.find((x) => x.k === k), el = document.querySelector('.card[data-k="' + CSS.escape(k) + '"]');
  if (it && el) el.outerHTML = card(it);
}
const player = new Audio();
$('#list').addEventListener('click', (e) => {
  const el = e.target.closest('.card'); if (!el) return;
  const k = el.dataset.k, d = dec(k);
  const p = e.target.closest('[data-i]');
  if (p) { const i = Number(p.dataset.i); if (i >= 0) { player.src = AUDIO[i]; player.play().catch(() => {}); } return; }
  const a = e.target.closest('[data-pic]');
  if (a) { d.pic = a.dataset.pic || null; if (d.picOk === undefined) d.picOk = true; rerenderCard(k); save(); return; }
  const s = e.target.closest('[data-f]');
  if (s) {
    const f = s.dataset.f, v = s.dataset.v;
    const val = f === 'picOk' ? v === 'ok' : v;
    d[f] = d[f] === val ? undefined : val; d.at = new Date().toISOString();
    rerenderCard(k); save();
  }
});
$('#list').addEventListener('change', (e) => {
  const ed = e.target.closest('[data-e]');
  if (ed) { const d = dec(ed.closest('.card').dataset.k); d['e_' + ed.dataset.e] = ed.value.trim(); d.at = new Date().toISOString(); save(); return; }
  const el = e.target.closest('[data-c]'); if (!el) return;
  dec(el.closest('.card').dataset.k).comment = el.value; save();
});
$('#fCat').onchange = render; $('#fState').onchange = render;
function exportJson() {
  const list = (v) => v === undefined ? null : v.split(',').map((x) => x.trim()).filter(Boolean);
  return JSON.stringify({ schema: 'word-media-review-v1', batch: DATA.batch, exported_at: new Date().toISOString(),
    items: DATA.items.map((it) => { const d = dec(it.k); return { key: it.k, word: d.word ?? null,
      edit: d.word === 'edit' ? { ukrainian_meaning: d.e_uk ?? null, gloss_uk: d.e_gloss ?? null, answers_uk: list(d.e_auk), answers_en: list(d.e_aen) } : null,
      pictogram: pic(it), pictogram_ok: d.picOk ?? null,
      audio: Object.fromEntries(it.au.map((a) => [a.loc, d['a_' + a.loc] ?? null])), comment: d.comment || null, decided_at: d.at || null }; }) }, null, 2);
}
$('#copy').onclick = async () => {
  try { await navigator.clipboard.writeText(exportJson()); $('#copy').textContent = 'Скопійовано'; }
  catch (e) { const ta = document.createElement('textarea'); ta.rows = 10; ta.readOnly = true; ta.value = exportJson(); $('#coverage').after(ta); ta.select(); }
};
render();
</script>
</body>
</html>
`;
}
