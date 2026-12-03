/**
 * «Сервер у браузері» для прототипу без входу (/demo).
 * Той самий Hono-застосунок API (`apps/api-worker`, Arch v1.4 F.1) і ті самі use-case'и (`@ew/application`),
 * але БД — PGlite (Postgres у WASM, як у тестах), збережена в IndexedDB, а замість Clerk — один синтетичний учень.
 * Не продуктовий шлях: у реальному застосунку вхід і БД не підміняються (ADR-0001, ADR-0004).
 */
import { PGlite } from '@electric-sql/pglite';
import { generateRecoveryCode, hashRecoveryCode } from '@ew/auth';
import type { SqlClient } from '@ew/db/sql';
// Відносний імпорт: API-воркер — окремий застосунок монорепо, не пакет.
import { createApp, type Env } from '../../../api-worker/src/app';
import { UPGRADES } from 'virtual:ew-demo-upgrades';

// v3: база розгортається з готового знімка; старі локальні бази v1/v2 більше не використовуються.
export const DEMO_DB = 'idb://ew-demo-v3';
/** Синтетичний акаунт (CLAUDE.md: без реальних даних дітей). */
export const DEMO_SUBJECT = 'demo_student_subject';
export const DEMO_USERNAME = 'demo_student';

export interface DemoServer {
  fetch: typeof fetch;
  reset(): Promise<void>;
  /** Тестовий інструмент: зарахувати слова активного блоку як вивчені (див. `passActiveBlock`). */
  passBlock(): Promise<number>;
  /** Тестовий інструмент: слова активного блоку — у READY_FOR_TEST, щоб пройти TEST (див. `readyActiveBlock`). */
  readyBlock(): Promise<number>;
  dueGreen(): Promise<number>;
}

async function isSeeded(db: PGlite): Promise<boolean> {
  const r = await db.query<{ t: string | null }>(
    `SELECT to_regclass('public.categories')::text AS t`,
  );
  if (!r.rows[0]?.t) return false;
  const c = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM categories`);
  return (c.rows[0]?.n ?? 0) > 0;
}

export async function prepare(db: PGlite): Promise<void> {
  if (!(await isSeeded(db))) {
    // SQL схеми й словника — окремий чанк: у звичайному запуску (готовий знімок) він не завантажується.
    const { DDL, SEED } = await import('virtual:ew-demo-db');
    await db.exec(DDL);
    // Одним викликом: тисячі окремих exec — це тисячі записів у IndexedDB.
    await db.exec(SEED.join(';\n'));
  }
  // Ідемпотентні дозаписи до вже засіяної бази (D-31: assessment_eligible для вхідного контролю).
  for (const s of UPGRADES) await db.exec(s);
}

/**
 * ТЕСТОВИЙ ІНСТРУМЕНТ ПРОТОТИПУ, не логіка продукту. У продукті слово стає GREEN лише після TEST A+B+C на сервері
 * (ТЗ §9.7); TEST ще не реалізовано, тож без цього скорочення в прототипі не видно ні листків на дереві, ні
 * наступних блоків слів. Працює лише з локальною базою браузера: слова активного блоку → `green`, блок → `completed`,
 * а `introduced_at` зсувається на добу назад, щоб денний ліміт нових слів (ТЗ §8.4) не зупиняв перевірку.
 * Повертає кількість зарахованих слів.
 */
export async function passActiveBlock(db: PGlite): Promise<number> {
  const r = await db.query<{ n: number }>(
    `WITH items AS (
       SELECT b.context_id, bi.learning_item_id
         FROM learning_blocks b JOIN learning_block_items bi ON bi.block_id = b.block_id
        WHERE b.state = 'active'),
     upd AS (
       UPDATE student_word_states s
          SET current_state = 'green', learned_at = now(), introduced_at = s.introduced_at - interval '1 day',
              state_version = s.state_version + 1
         FROM items i
        WHERE s.context_id = i.context_id AND s.learning_item_id = i.learning_item_id
        RETURNING 1)
     SELECT count(*)::int AS n FROM upd`,
  );
  await db.query(
    `UPDATE learning_blocks SET state = 'completed', completed_at = now() WHERE state = 'active'`,
  );
  return r.rows[0]?.n ?? 0;
}

/**
 * Тестове скорочення шляху ігри → READY_FOR_TEST (поки ігрові факти не зараховуються на сервері — PR #78):
 * слова активного блоку в LEARNING стають готовими до TEST. Далі — справжній TEST і листок (ADR-0011).
 */
export async function readyActiveBlock(db: PGlite): Promise<number> {
  const r = await db.query<{ n: number }>(
    `WITH items AS (
       SELECT b.context_id, bi.learning_item_id
         FROM learning_blocks b JOIN learning_block_items bi ON bi.block_id = b.block_id
        WHERE b.state = 'active'),
     upd AS (
       UPDATE student_word_states s
          SET current_state = 'ready_for_test', queue_entered_at = now(), state_version = s.state_version + 1
         FROM items i
        WHERE s.context_id = i.context_id AND s.learning_item_id = i.learning_item_id AND s.current_state = 'learning'
        RETURNING 1)
     SELECT count(*)::int AS n FROM upd`,
  );
  return r.rows[0]?.n ?? 0;
}

/**
 * Тестове скорочення часу до повторення (ADR-0012): вивчені слова (GREEN / YELLOW) стають «на сьогодні», щоб PRACTICE
 * можна було спробувати без очікування наступного learning day. Доменний стан слів не змінюється — лише due_at.
 */
export async function dueGreenWords(db: PGlite): Promise<number> {
  const r = await db.query<{ n: number }>(
    `WITH upd AS (
       UPDATE memory_states m SET due_at = now() - interval '1 minute'
         FROM student_word_states s
        WHERE s.context_id = m.context_id AND s.learning_item_id = m.learning_item_id
          AND s.current_state IN ('green', 'yellow') AND m.due_at > now()
        RETURNING 1)
     SELECT count(*)::int AS n FROM upd`,
  );
  return r.rows[0]?.n ?? 0;
}

/** Hono-застосунок API поверх PGlite; fetch приймає ті самі шляхи `/api/v1/...`, що й продуктовий клієнт. */
export function demoFetch(db: PGlite): typeof fetch {
  const sql: SqlClient = {
    query: async (text, params) => (await db.query(text, params ?? [])).rows as never[],
  };
  const app = createApp(undefined, () => ({
    authenticate: async () => ({ ok: true, subject: DEMO_SUBJECT }),
    sql: () => sql,
    providerUsername: async () => DEMO_USERNAME,
    setProviderPassword: async () => 'ok',
    recoveryCodes: { generate: () => generateRecoveryCode(), hash: hashRecoveryCode },
    joinKeys: () => ({ current: null, byVersion: () => null }),
  }));
  const env = {} as Env;
  return (input, init) => {
    const req =
      input instanceof Request
        ? input
        : new Request(
            new URL(String(input), globalThis.location?.origin ?? 'http://demo.local'),
            init,
          );
    return Promise.resolve(app.fetch(req, env));
  };
}

const idbName = (dataDir: string) => `/pglite/${dataDir.slice('idb://'.length)}`;
const readyKey = (dataDir: string) => `ew-demo-db-ready:${dataDir}`;

function dropIdb(dataDir: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(idbName(dataDir));
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

/** Файл за адресою; null — не завантажився. */
async function fetchBytes(url: string | null): Promise<ArrayBuffer | null> {
  if (!url) return null;
  try {
    const res = await fetch(url);
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

/** Розпакувати gzip у браузері; якщо CDN уже розпакував (немає сигнатури 1f 8b) — як є. */
async function gunzip(buf: ArrayBuffer): Promise<Blob> {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return new Blob([buf]);
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).blob();
}

/** Стиснута файлова система Postgres (замість нестиснутих 6 МБ `pglite.data`); undefined — стандартний шлях PGlite. */
async function fsBundle(): Promise<Blob | undefined> {
  try {
    const { FS_BUNDLE_GZ_URL } = await import('virtual:ew-demo-snapshot');
    const buf = await fetchBytes(FS_BUNDLE_GZ_URL);
    return buf ? await gunzip(buf) : undefined;
  } catch {
    return undefined;
  }
}

/** Скомпілювати модуль WASM під час завантаження; undefined — PGlite завантажить сам. */
async function compileWasm(
  pick: (m: typeof import('virtual:ew-demo-snapshot')) => string | null,
): Promise<WebAssembly.Module | undefined> {
  try {
    const url = pick(await import('virtual:ew-demo-snapshot'));
    if (!url) return undefined;
    return await WebAssembly.compileStreaming(fetch(url));
  } catch {
    return undefined;
  }
}

/** Готовий знімок бази (збирається під час збірки); null — знімка немає або він не завантажився. */
async function fetchSnapshot(): Promise<File | null> {
  try {
    const { SNAPSHOT_URL } = await import('virtual:ew-demo-snapshot');
    const buf = await fetchBytes(SNAPSHOT_URL);
    return buf ? new File([buf], 'demo-db.tgz', { type: 'application/x-gzip' }) : null;
  } catch {
    return null;
  }
}

/**
 * Відкрити базу прототипу. Перший запуск у браузері: розпакувати готовий знімок (схема, словник і медіа вже в ньому),
 * це секунди замість десятків секунд на DDL і тисячі INSERT. Далі база просто відкривається з IndexedDB.
 */
async function openDb(dataDir: string, onStage?: (stage: DemoStartStage) => void): Promise<PGlite> {
  const idb = dataDir.startsWith('idb://') && typeof indexedDB !== 'undefined';
  // Обидва файли качаються паралельно.
  const fresh = idb && globalThis.localStorage?.getItem(readyKey(dataDir)) !== '1';
  onStage?.('download');
  const [bundle, snapshot, pgliteWasmModule, initdbWasmModule] = await Promise.all([
    fsBundle(),
    fresh ? fetchSnapshot() : null,
    compileWasm((m) => m.PGLITE_WASM_URL),
    compileWasm((m) => m.INITDB_WASM_URL),
  ]);
  const wasm = { pgliteWasmModule, initdbWasmModule };
  onStage?.('open');
  if (fresh) {
    if (snapshot) {
      await dropIdb(dataDir);
      try {
        const db = new PGlite(dataDir, {
          loadDataDir: snapshot,
          fsBundle: bundle,
          ...wasm,
        });
        await db.waitReady;
        await prepare(db);
        globalThis.localStorage?.setItem(readyKey(dataDir), '1');
        return db;
      } catch {
        await dropIdb(dataDir); // знімок не підійшов — звичайний шлях нижче
      }
    }
  }
  const db = new PGlite(dataDir, { fsBundle: bundle, ...wasm });
  await prepare(db);
  if (idb) globalThis.localStorage?.setItem(readyKey(dataDir), '1');
  return db;
}

/** Етап запуску прототипу — для підпису на екрані завантаження. */
export type DemoStartStage = 'download' | 'open';

export async function startDemoServer(
  dataDir: string = DEMO_DB,
  onStage?: (stage: DemoStartStage) => void,
): Promise<DemoServer> {
  let db = await openDb(dataDir, onStage);
  let fetchImpl = demoFetch(db);
  return {
    fetch: (input, init) => fetchImpl(input, init),
    passBlock: () => passActiveBlock(db),
    readyBlock: () => readyActiveBlock(db),
    dueGreen: () => dueGreenWords(db),
    async reset() {
      await db.close();
      if (dataDir.startsWith('idb://')) {
        globalThis.localStorage?.removeItem(readyKey(dataDir));
        await dropIdb(dataDir);
      }
      db = await openDb(dataDir);
      fetchImpl = demoFetch(db);
    },
  };
}
