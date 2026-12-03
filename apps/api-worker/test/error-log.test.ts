import { describe, expect, it } from 'vitest';
import { describeError } from '../src/error-log';

function neonError(message: string, code?: string) {
  const e = new Error(message) as Error & { code?: string };
  e.name = 'NeonDbError';
  if (code) e.code = code;
  return e;
}

describe('describeError', () => {
  it('ConfigError → only the variable name', () => {
    const e = new Error('DATABASE_URL');
    e.name = 'ConfigError';
    expect(describeError(e)).toEqual({ error: 'ConfigError', missing: 'DATABASE_URL' });
  });

  it('auth failure (class 28) → sqlstate + message', () => {
    expect(
      describeError(neonError('password authentication failed for user "ew_app"', '28P01')),
    ).toEqual({
      error: 'NeonDbError',
      sqlstate: '28P01',
      detail: 'password authentication failed for user "ew_app"',
    });
  });

  it('data errors keep only sqlstate (message may contain values)', () => {
    expect(
      describeError(neonError('invalid input syntax for type uuid: "alice"', '22P02')),
    ).toEqual({
      error: 'NeonDbError',
      sqlstate: '22P02',
    });
  });

  it('driver errors without sqlstate: message scrubbed of URLs and Neon secrets', () => {
    const d = describeError(
      neonError(
        'Error connecting to database: postgresql://ew_app:npg_abc123@ep-x.neon.tech/db failed',
      ),
    );
    expect(d.detail).not.toContain('npg_abc123');
    expect(d.detail).not.toContain('ep-x.neon.tech');
  });

  it('other errors → name only', () => {
    expect(describeError(new TypeError('boom secret'))).toEqual({ error: 'TypeError' });
  });
});
