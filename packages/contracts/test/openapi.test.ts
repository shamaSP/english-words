import { readFileSync } from 'node:fs';
import { validate } from '@readme/openapi-parser';
import { describe, expect, it } from 'vitest';
import { ErrorResponse, buildOpenApi, parseResponseSchema } from '../src/index.ts';

const COMMITTED = new URL('../../../docs/api/openapi.json', import.meta.url);

describe('OpenAPI 3.1 artifact (ТЗ v1.2 §20.23)', () => {
  it('is a valid OpenAPI 3.1 document', async () => {
    const result = await validate(structuredClone(buildOpenApi()) as never);
    expect(result.valid, JSON.stringify(result, null, 1)).toBe(true);
  });

  it('committed docs/api/openapi.json is up to date (drift blocks CI)', () => {
    const committed = JSON.parse(readFileSync(COMMITTED, 'utf8'));
    expect(committed, 'run `pnpm --filter @ew/contracts openapi` and commit').toEqual(
      JSON.parse(JSON.stringify(buildOpenApi())),
    );
  });

  it('parses response schema names from F.1', () => {
    expect(parseResponseSchema('Page<ClassMember>')).toEqual({
      name: 'ClassMember',
      wrapper: 'page',
    });
    expect(parseResponseSchema('ContextSummary[]')).toEqual({
      name: 'ContextSummary',
      wrapper: 'array',
    });
    expect(parseResponseSchema('JoinOutcome(active|pending)')).toEqual({
      name: 'JoinOutcome',
      wrapper: 'none',
    });
  });
});

describe('ErrorResponse (ТЗ v1.2 §20.18)', () => {
  const ok = {
    request_id: 'req-1',
    code: 'STATE_VERSION_CONFLICT',
    message_key: 'error.stale',
    retryable: false,
  };

  it('accepts a catalogued code and optional version hints', () => {
    expect(ErrorResponse.parse({ ...ok, current_state_version: 18 })).toMatchObject(ok);
  });

  it('rejects unknown codes and unknown fields (no silent mapping, §20.1)', () => {
    expect(() => ErrorResponse.parse({ ...ok, code: 'SOMETHING_ELSE' })).toThrow();
    expect(() => ErrorResponse.parse({ ...ok, machine_code: 'X' })).toThrow();
  });
});
