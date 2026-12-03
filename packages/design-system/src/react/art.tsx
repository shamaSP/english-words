/**
 * Службові іконки інтерфейсу з затверджених PNG: вирізані (scripts/ui-art/extract_icons.py) і переведені у вектор
 * (scripts/ui-art/vectorize.py) — ті самі штрихи й кольори, але чіткі на будь-якому екрані.
 */
import arrowRight from '../art/icon-arrow-right.svg';
import back from '../art/icon-back.svg';
import chevron from '../art/icon-chevron.svg';
import done from '../art/icon-done.svg';
import help from '../art/icon-help.svg';
import lock from '../art/icon-lock.svg';
import next from '../art/icon-next.svg';
import play from '../art/icon-play.svg';
import prev from '../art/icon-prev.svg';
import repeat from '../art/icon-repeat.svg';
import settings from '../art/icon-settings.svg';
import speaker from '../art/icon-speaker.svg';
import user from '../art/icon-user.svg';

export const uiArt = {
  arrowRight,
  back,
  chevron,
  done,
  help,
  lock,
  next,
  play,
  prev,
  repeat,
  settings,
  speaker,
  user,
} as const;
export type UiArt = keyof typeof uiArt;

/** Декоративне зображення іконки: назву несе текст або aria-label елемента-власника. */
export function ArtIcon({
  name,
  size,
  className,
}: {
  name: UiArt;
  size: number;
  className?: string;
}) {
  return (
    <img
      src={uiArt[name]}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className ? `ew-art ${className}` : 'ew-art'}
      style={{ height: size, width: 'auto' }}
    />
  );
}
