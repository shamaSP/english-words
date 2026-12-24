import { afterEach, describe, expect, it, vi } from 'vitest';
import { freshVersion } from './preload';

/** Service worker, у якого під час перевірки знайшлася нова версія. */
function installNewVersion() {
  const incoming = Object.assign(new EventTarget(), { state: 'installing' });
  const container = Object.assign(new EventTarget(), {
    controller: { version: 'old' },
    getRegistration: async () => ({
      update: async () => undefined,
      installing: incoming,
      waiting: null,
    }),
  });
  vi.stubGlobal('navigator', { serviceWorker: container });
  return {
    activate() {
      container.controller = { version: 'new' };
      container.dispatchEvent(new Event('controllerchange'));
    },
    fail() {
      incoming.state = 'redundant';
      incoming.dispatchEvent(new Event('statechange'));
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('freshVersion — нова версія лише під прелоадером', () => {
  it('прелоадер ще видно → сторінка перезавантажується', async () => {
    const sw = installNewVersion();
    const reload = vi.fn();
    void freshVersion(() => true, reload);
    await settle();
    sw.activate();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('прелоадер уже зник (повільна мережа) → учня посеред роботи не перезавантажуємо', async () => {
    const sw = installNewVersion();
    const reload = vi.fn();
    const done = freshVersion(() => false, reload);
    await settle();
    sw.activate();
    await done;
    expect(reload).not.toHaveBeenCalled();
  });

  it('встановлення нової версії зірвалося → прелоадер не чекає до межі', async () => {
    const sw = installNewVersion();
    const reload = vi.fn();
    const done = freshVersion(() => true, reload);
    await settle();
    sw.fail();
    await done;
    expect(reload).not.toHaveBeenCalled();
  });
});
