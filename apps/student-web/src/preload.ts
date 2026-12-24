/**
 * Прелоадер (власник 26.11.2026: «на початку зробити прелоадер, щоб спочатку все завантажилося і не глючило під час
 * користування»; 14:09: «після прелоадера не має бути повторного завантаження, все завантаження має бути під час
 * прелоадера»). Під прелоадером вантажаться й декодуються: шрифт, усі шари головного екрана, ілюстрації інших екранів
 * і код п'яти ігор; а ще він чекає, доки сам застосунок закінчить своє завантаження (вхід, дані учня — поки в `#root`
 * є `.st-loading` або `[aria-busy="true"]`). Лише тоді прибирає `#ew-preloader`. Не довше `MAX_WAIT_MS`.
 */
import { gameArt, gamesIntroArt, homeArt, navArt, testArt, testsArt } from './student/art';

const MAX_WAIT_MS = 15000;
const WIDE = '(min-width: 720px)';

function decode(src: string): Promise<void> {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  return img.decode().catch(
    () =>
      new Promise<void>((done) => {
        if (img.complete) return done();
        img.onload = img.onerror = () => done();
      }),
  );
}

/**
 * Поступ малюється плавно (rAF): показане значення наздоганяє ціль, а поки чекаємо — сама ціль повільно
 * повзе до 90 %, щоб лінія й відсотки рухалися навіть на повільній мережі (власник 26.11: «анімація не працює,
 * додати відсотки»). Довжини в одиницях SVG (без pathLength, який Safari ігнорує для dash).
 */
function progressView(root: HTMLElement) {
  const ink = root.querySelector<SVGPathElement>('.ew-pl__ink');
  const hl = root.querySelector<SVGPathElement>('.ew-pl__hl');
  const pct = root.querySelector<HTMLElement>('.ew-pl__pct');
  const lenInk = ink?.getTotalLength?.() ?? 240;
  const lenHl = hl?.getTotalLength?.() ?? 240;
  // CSS-анімація до запуску JS дійшла приблизно сюди — продовжуємо з того місця
  const start = ink
    ? Math.max(
        0,
        Math.min(0.35, 1 - Number(getComputedStyle(ink).strokeDashoffset.replace('px', '')) / 250),
      )
    : 0;
  for (const [el, L] of [
    [ink, lenInk],
    [hl, lenHl],
  ] as const) {
    if (!el) continue;
    el.style.strokeDasharray = `${L} ${L * 2}`;
    el.style.strokeDashoffset = String(L * (1 - start));
  }
  root.setAttribute('data-js', '');
  let shown = start;
  let target = start;
  let real = 0;
  let raf = 0;
  const t0 = performance.now();
  const draw = (now: number) => {
    // повзе саме до 90 %, але ніколи не відстає від реального поступу
    const creep = 0.9 * (1 - Math.exp(-(now - t0) / 2500));
    target = Math.max(real, Math.min(0.9, Math.max(target, creep)), real >= 1 ? 1 : 0);
    shown += (target - shown) * (real >= 1 ? 0.28 : 0.12);
    if (target - shown < 0.002) shown = target;
    if (ink) ink.style.strokeDashoffset = String(lenInk * (1 - shown));
    if (hl) hl.style.strokeDashoffset = String(lenHl * (1 - shown));
    if (pct) pct.textContent = `${Math.round(shown * 100)} %`;
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  return {
    set(p: number) {
      real = Math.max(real, p);
    },
    /** Дочекатися, доки лінія дійде до 100 %, і зупинити анімацію. */
    complete(): Promise<void> {
      real = 1;
      return new Promise((done) => {
        const check = () => {
          if (shown >= 0.999) {
            cancelAnimationFrame(raf);
            if (pct) pct.textContent = '100 %';
            done();
          } else setTimeout(check, 30);
        };
        check();
      });
    },
  };
}

/** Ілюстрації інших екранів і код ігор — теж під прелоадером, щоб потім нічого не довантажувалось. */
function restTasks(): Promise<unknown>[] {
  const urls = [
    ...Object.values(testArt),
    ...Object.values(testsArt),
    ...Object.values(gameArt),
    gamesIntroArt,
  ];
  return [
    ...urls.map(decode),
    import('./games/catch/CatchDemo'),
    import('./games/pop-rush/PopRushDemo'),
    import('./games/lane-runner/LaneRunnerDemo'),
    import('./games/platform-jump/PlatformJumpDemo'),
    import('./games/word-wheels/WordWheelsDemo'),
  ].map((p) => p.catch(() => undefined));
}

/** Застосунок готовий: у `#root` щось намальовано й немає індикаторів завантаження ~300 мс поспіль. */
function appSettled(): Promise<void> {
  const root = document.getElementById('root');
  if (!root) return Promise.resolve();
  const busy = () =>
    root.childElementCount === 0 || !!root.querySelector('.st-loading, [aria-busy="true"]');
  return new Promise((done) => {
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      if (busy()) return;
      timer = window.setTimeout(() => {
        if (busy()) return;
        mo.disconnect();
        done();
      }, 300);
    };
    const mo = new MutationObserver(check);
    mo.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-busy', 'class'],
    });
    check();
  });
}

/**
 * Свіжа версія під прелоадером (власник 26.11 20:54 бачив на своєму пристрої вже прибране сонце — стару версію з кешу
 * service worker). Якщо на сервері нова версія, новий service worker встановлюється, поки видно прелоадер, і сторінка
 * перезавантажується ще під ним — тож після прелоадера завжди остання версія і жодного повторного завантаження.
 * Перший візит (сторінка не з кешу) і браузери без service worker — нічого не чекаємо.
 */
const RELOAD_KEY = 'ew-sw-reload-at';
export function freshVersion(
  /** Після межі очікування учень уже працює: тоді сторінку не перезавантажуємо, нова версія — з наступного відкриття. */
  preloading: () => boolean,
  reload: () => void = () => window.location.reload(),
): Promise<void> {
  const sw = navigator.serviceWorker;
  const initial = sw?.controller;
  if (!sw || !initial) return Promise.resolve();
  // новий service worker міг уже перехопити сторінку (skipWaiting + clientsClaim), поки ми чекали
  const changed = new Promise<void>((resolve) =>
    sw.addEventListener('controllerchange', () => resolve(), { once: true }),
  );
  return sw
    .getRegistration()
    .then(async (reg) => {
      if (!reg) return;
      await reg.update().catch(() => undefined);
      const incoming = reg.installing ?? reg.waiting;
      if (incoming) {
        reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
        // Встановлення може зірватися (мережа) — тоді controllerchange не прийде.
        const failed = new Promise<void>((resolve) =>
          incoming.addEventListener('statechange', () => {
            if (incoming.state === 'redundant') resolve();
          }),
        );
        await Promise.race([changed, failed]);
      }
      if (sw.controller === initial) return; // версія та сама
      if (!preloading()) return;
      let last = 0;
      try {
        last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
      } catch {
        /* приватний режим */
      }
      if (Date.now() - last < 30_000) return; // уже перезавантажувались щойно — без циклу
      try {
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      } catch {
        /* приватний режим */
      }
      reload();
      await new Promise<never>(() => undefined); // прелоадер лишається до перезавантаження
    })
    .catch(() => undefined);
}

export function runPreloader(): void {
  const root = document.getElementById('ew-preloader');
  if (!root) return;
  const art = window.matchMedia?.(WIDE).matches ? homeArt.desktop : homeArt.mobile;
  let finished = false;
  const tasks: Promise<unknown>[] = [
    decode(art.land),
    decode(art.crown),
    decode(art.front),
    ...art.clouds.map((c) => decode(c.src)),
    ...Object.values(navArt).map(decode),
    document.fonts?.ready ?? Promise.resolve(),
    ...restTasks(),
    appSettled(),
    freshVersion(() => !finished),
  ];
  const view = progressView(root);
  let done = 0;
  for (const t of tasks)
    void t.then(() => {
      done += 1;
      view.set(done / tasks.length);
    });
  const finish = () => {
    if (finished) return;
    finished = true;
    void view.complete().then(() =>
      setTimeout(() => {
        root.hidden = true;
        root.setAttribute('aria-busy', 'false');
      }, 150),
    );
  };
  void Promise.all(tasks).then(finish);
  setTimeout(finish, MAX_WAIT_MS);
}
