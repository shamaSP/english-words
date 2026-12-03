import type { CSSProperties } from 'react';

/**
 * Pen-піктограма слова (DS §9A): SVG намальовано `currentColor`, тож як `<img>` він був би чорним.
 * Тому файл — маска, а колір — чорнило поточного тексту; штрихування зберігає прозорість маски.
 * Декоративна: слово й переклад уже є текстом поруч (alt порожній, aria-hidden).
 */
export function WordPictogram({ src, className }: { src: string; className?: string }) {
  const style = {
    WebkitMaskImage: `url("${src}")`,
    maskImage: `url("${src}")`,
  } as CSSProperties;
  return (
    <span
      className={['ew-pictogram', className].filter(Boolean).join(' ')}
      style={style}
      aria-hidden="true"
      data-src={src}
    />
  );
}

let current: HTMLAudioElement | null = null;
/** Програти озвучку слова (ТЗ §6.5). Новий запуск зупиняє попередній. Помилку відтворення не показуємо як помилку навчання. */
export function playWordAudio(src: string, onEnded?: () => void): void {
  if (typeof Audio === 'undefined') return;
  current?.pause();
  const a = new Audio(src);
  current = a;
  // «Відтворено» = дограло до кінця (ADR-0009 §1: модальність зараховується лише якщо стимул справді прозвучав)
  if (onEnded) a.addEventListener('ended', onEnded, { once: true });
  // play() у старих браузерах і jsdom може повернути не Promise; автозапуск браузер може заборонити — це не помилка
  try {
    const r = a.play() as Promise<void> | undefined;
    if (r && typeof r.catch === 'function') r.catch(() => undefined);
  } catch {
    // немає аудіо-рушія — слово просто не прозвучить
  }
}
