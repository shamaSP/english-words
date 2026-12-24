import { describe, expect, it, vi } from 'vitest';
import { type ApiResult, commandWithRetry } from './client';

const ok: ApiResult<string> = { ok: true, status: 200, data: 'done' };
const fail = (status: number, code: string): ApiResult<string> => ({
  ok: false,
  status,
  code,
  retryable: false,
});

function apiOf(...results: ApiResult<string>[]) {
  const command = vi.fn(async (path: string, body: unknown, key: string) => {
    void [path, body, key];
    return results.shift()!;
  });
  return { command, api: { command } as unknown as Parameters<typeof commandWithRetry>[0] };
}

describe('commandWithRetry (ТЗ §20.15, §22.2)', () => {
  it.each([
    ['немає мережі', fail(0, 'NETWORK')],
    ['сервер тимчасово недоступний', fail(503, 'DEPENDENCY_UNAVAILABLE')],
  ])('%s → один повтор тим самим ключем і тілом', async (_name, first) => {
    const { api, command } = apiOf(first, ok);
    expect(await commandWithRetry(api, '/x', { a: 1 }, 0)).toEqual(ok);
    expect(command).toHaveBeenCalledTimes(2);
    expect(command.mock.calls[1]).toEqual(command.mock.calls[0]);
  });

  it('другий збій поспіль повертається як помилка — без циклу', async () => {
    const { api, command } = apiOf(fail(0, 'NETWORK'), fail(0, 'NETWORK'));
    expect((await commandWithRetry(api, '/x', {}, 0)).ok).toBe(false);
    expect(command).toHaveBeenCalledTimes(2);
  });

  it.each([
    [409, 'STATE_VERSION_CONFLICT'],
    [429, 'RATE_LIMITED'],
  ])('рішення сервера %i %s не повторюється', async (status, code) => {
    const { api, command } = apiOf(fail(status, code));
    await commandWithRetry(api, '/x', {}, 0);
    expect(command).toHaveBeenCalledTimes(1);
  });
});
