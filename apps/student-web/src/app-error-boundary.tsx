/**
 * Захист від білого екрана (план 2.1, оцінка 02.12).
 *
 * 1. Будь-яка помилка рендеру → людський екран «Щось зламалося» з «Оновити сторінку» замість порожньої сторінки.
 * 2. Після деплою старі шматки бандла зникають з сервера: відкрита вкладка не може завантажити lazy-екран
 *    (`vite:preloadError` / «Failed to fetch dynamically imported module»). Тоді — одне автоматичне перезавантаження;
 *    повтор у межах хвилини не перезавантажує (щоб не зациклитись), а показує екран.
 *
 * Стан учня живе на сервері (PROJECT_BRIEF §8 п. 1), тож перезавантаження нічого не губить.
 */
import { Button, Card, GraphPaper, Text } from '@ew/design-system';
import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOAD_KEY = 'ew.reload-after-stale-chunk';
const RELOAD_WINDOW_MS = 60_000;

/** Помилка завантаження шматка бандла, якого вже немає після деплою. */
export function isStaleChunkError(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Unable to preload CSS/i.test(
    msg,
  );
}

/**
 * Перезавантажити сторінку один раз на хвилину. Повертає `false`, якщо щойно вже перезавантажували —
 * тоді треба показати екран помилки, а не крутити перезавантаження.
 */
export function reloadOnce(
  reload: () => void = () => window.location.reload(),
  now: number = Date.now(),
): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
  } catch {
    // сховище недоступне — перезавантажуємо без запам'ятовування, але лише цей раз
  }
  if (now - last < RELOAD_WINDOW_MS) return false;
  try {
    sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    // нічого
  }
  reload();
  return true;
}

interface Props {
  readonly children: ReactNode;
  /** Для тестів. */
  readonly reload?: () => void;
}

export class AppErrorBoundary extends Component<Props, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (isStaleChunkError(error) && reloadOnce(this.props.reload)) return;
    console.error('AppErrorBoundary', error, info.componentStack);
  }

  override render(): ReactNode {
    if (this.state.error == null) return this.props.children;
    const reload = this.props.reload ?? (() => window.location.reload());
    return (
      <GraphPaper className="ew-root">
        <main className="app-crash" aria-labelledby="app-crash-title">
          <Card seed={517}>
            <Text as="h1" variant="h2" id="app-crash-title">
              Щось зламалося
            </Text>
            <Text>
              Сторінка не змогла відкритися. Твій прогрес збережено — просто онови сторінку.
            </Text>
            <Button onClick={reload}>Оновити сторінку</Button>
            <Button
              variant="secondary"
              onClick={() => {
                window.location.href = '/';
              }}
            >
              На головну
            </Button>
          </Card>
        </main>
      </GraphPaper>
    );
  }
}
