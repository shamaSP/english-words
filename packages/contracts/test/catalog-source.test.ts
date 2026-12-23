/**
 * Каталог операцій і помилок звіряється з нормативними джерелами при кожному запуску:
 * Arch v1.4 App F.1 / F.3 і ТЗ v1.2 §20.18 (read-only, docs/sources/originals).
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALL_OPERATIONS,
  ERRATA_OPERATIONS,
  ERRORS,
  OPERATIONS,
  operationMeta,
} from '../src/index.ts';

const ARCH_URL = new URL(
  '../../../docs/sources/originals/architecture/English_Words_App_Architecture_v1.4.md',
  import.meta.url,
);
const TZ_URL = new URL(
  '../../../docs/sources/originals/product/TZ_English_Words_App_Etap_1_v1.2.md',
  import.meta.url,
);
// Специфікації лежать у приватному репозиторії (ADR-0017). У публічному CI їх немає — звірка з джерелами
// виконується в CI штабу, який кладе docs/sources поруч із кодом.
const HAS_SPECS = existsSync(ARCH_URL) && existsSync(TZ_URL);
const ARCH = HAS_SPECS ? readFileSync(ARCH_URL, 'utf8') : '';
const TZ = HAS_SPECS ? readFileSync(TZ_URL, 'utf8') : '';

function tableAfter(doc: string, heading: string): string[][] {
  if (!HAS_SPECS) return []; // describe.skipIf не зупиняє код у тілі describe під час збору тестів
  const lines = doc.split('\n');
  const start = lines.findIndex((l) => l.startsWith(heading));
  expect(start, `heading ${heading}`).toBeGreaterThan(-1);
  const rows: string[][] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('#')) break;
    if (!l.startsWith('| ') || l.startsWith('|---')) continue;
    rows.push(
      l
        .slice(2, -2)
        .split(' | ')
        .map((c) => c.trim().replaceAll('\\|', '|')),
    );
  }
  return rows.slice(1); // без заголовка
}

/** Назви з Arch F.3, які замінено назвами з ТЗ §20.18 (CONFLICTS N-13). */
const SUPERSEDED: Record<string, string> = {
  AUTHENTICATION_REQUIRED: 'UNAUTHENTICATED',
  IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_REQUEST: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
  ACTIVE_SESSION_EXISTS: 'ACTIVE_ASSESSMENT_EXISTS',
};

describe.skipIf(!HAS_SPECS)('Arch v1.4 F.1 operation catalog', () => {
  const source = tableAfter(ARCH, '### F.1.');

  it('matches the source table row by row (52 operations)', () => {
    expect(source).toHaveLength(52);
    expect(
      OPERATIONS.map((o) => [
        o.area,
        `${o.method} ${o.path}`,
        o.operationId,
        o.auth,
        o.writeContract,
        o.success,
      ]),
    ).toEqual(source);
  });

  it('has unique operationIds and method+path pairs', () => {
    expect(new Set(OPERATIONS.map((o) => o.operationId)).size).toBe(OPERATIONS.length);
    expect(new Set(OPERATIONS.map((o) => `${o.method} ${o.path}`)).size).toBe(OPERATIONS.length);
  });

  it('requires Idempotency-Key on every mutating operation (ТЗ v1.2 §20.15, §20.23)', () => {
    for (const o of OPERATIONS.filter((x) => x.method !== 'GET')) {
      expect(operationMeta(o).requiresIdempotencyKey, o.operationId).toBe(true);
    }
  });

  it('formal answers carry question_token and exposures carry interaction_token', () => {
    for (const o of OPERATIONS.filter((x) => /answer/i.test(x.operationId))) {
      expect(operationMeta(o).requiresQuestionToken, o.operationId).toBe(true);
    }
    expect(
      operationMeta(OPERATIONS.find((o) => o.operationId === 'recordExposure')!)
        .requiresInteractionToken,
    ).toBe(true);
  });
});

describe.skipIf(!HAS_SPECS)('error catalog = ТЗ v1.2 §20.18 ∪ Arch v1.4 F.3', () => {
  it('contains every ТЗ §20.18 code with the ТЗ HTTP status', () => {
    for (const [http, code] of tableAfter(TZ, '### 20.18.')) {
      expect(ERRORS, code).toHaveProperty(code);
      expect(ERRORS[code as keyof typeof ERRORS].status, code).toBe(Number(http));
    }
  });

  it('contains every Arch F.3 code (or its ТЗ replacement)', () => {
    const tzCodes = new Set(tableAfter(TZ, '### 20.18.').map((r) => r[1]));
    for (const [http, code] of tableAfter(ARCH, '### F.3.')) {
      const actual = SUPERSEDED[code] ?? code;
      expect(ERRORS, code).toHaveProperty(actual);
      if (!tzCodes.has(actual))
        expect(ERRORS[actual as keyof typeof ERRORS].status, code).toBe(Number(http));
    }
  });
});

describe('ERRATA operations (docs/decisions/ERRATA.md)', () => {
  it('E-09, E-10, E-20, E-21, E-27, E-29: errata operations are added without changing the source table', () => {
    expect(ERRATA_OPERATIONS.map((o) => `${o.method} ${o.path} ${o.operationId}`)).toEqual([
      'POST /api/v1/me createProfile',
      'POST /api/v1/me/recovery-code issueRecoveryCode',
      'POST /api/v1/recovery/redeem redeemRecoveryCode',
      'GET /api/v1/teacher/classes listTeacherClasses',
      'GET /api/v1/contexts/{id}/check-plan getCheckPlan',
      'POST /api/v1/learning-blocks/{id}/recall recordBlockRecall',
      'GET /api/v1/teacher/classes/{id}/words getTeacherClassWords',
      'POST /api/v1/teacher/classes/{id}/word-list-check checkTeacherWordList',
      'POST /api/v1/teacher/classes/{id}/word-changes changeTeacherClassWords',
    ]);
    expect(ALL_OPERATIONS).toHaveLength(OPERATIONS.length + ERRATA_OPERATIONS.length);
    expect(new Set(ALL_OPERATIONS.map((o) => `${o.method} ${o.path}`)).size).toBe(
      ALL_OPERATIONS.length,
    );
    expect(operationMeta(ERRATA_OPERATIONS[0]).requiresIdempotencyKey).toBe(true);
    expect(operationMeta(ERRATA_OPERATIONS[1]).requiresIdempotencyKey).toBe(true);
    // Публічна операція: немає actor_subject для idempotency-запису; повтор безпечний (код одноразовий).
    expect(operationMeta(ERRATA_OPERATIONS[2]).requiresIdempotencyKey).toBe(false);
    expect(operationMeta(ERRATA_OPERATIONS[5]).requiresIdempotencyKey).toBe(true);
    // Звіряння списку нічого не записує: повтор безпечний без ключа.
    expect(operationMeta(ERRATA_OPERATIONS[7]).requiresIdempotencyKey).toBe(false);
  });
});
