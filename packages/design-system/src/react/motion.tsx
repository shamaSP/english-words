/**
 * Спільні патерни руху Design System v1.3 §10 для React. Стилі — `motion.css`.
 *
 * Головне правило §10: рух не володіє станом застосунку. Тому тут немає `onAnimationEnd`, від якого залежала б
 * логіка: `usePresence` знімає елемент за таймером токена (а під reduced-motion — одразу), `PageTransition`
 * перемикає вміст миттєво й лише програє появу нового.
 */
import {
  type CSSProperties,
  type ElementType,
  type HTMLAttributes,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { motion as motionMs } from '../tokens.ts';

export type MotionPattern =
  | 'press'
  | 'success'
  | 'errorShake'
  | 'enter'
  | 'exit'
  | 'morph'
  | 'grow'
  | 'progress'
  | 'levelTransition';

/** Клас патерну. Єдине місце, де назви §10 зіставлено з CSS. */
export const motionClass: Record<MotionPattern, string> = {
  press: 'ew-motion-press',
  success: 'ew-motion-success',
  errorShake: 'ew-motion-error-shake',
  enter: 'ew-motion-enter',
  exit: 'ew-motion-exit',
  morph: 'ew-motion-morph',
  grow: 'ew-motion-grow',
  progress: 'ew-motion-progress',
  levelTransition: 'ew-motion-level-transition',
};

/** Тривалість патерну в мс — для таймерів, що не чекають на завершення анімації. */
export const motionDuration: Record<MotionPattern, number> = {
  press: motionMs.instant,
  success: motionMs.normal,
  errorShake: motionMs.slow,
  enter: motionMs.normal,
  exit: motionMs.fast,
  morph: motionMs.normal,
  grow: motionMs.slow,
  progress: motionMs.slow,
  levelTransition: motionMs.levelTransition,
};

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

type MotionProps = HTMLAttributes<HTMLElement> & {
  as?: ElementType;
  pattern: MotionPattern;
  /** Порядковий номер у каскаді (enter, grow): затримка = index × крок, не більше шести кроків. */
  index?: number;
  children?: ReactNode;
};

/** Обгортка, що вішає спільний патерн руху на будь-який елемент. */
export function Motion({
  as: Tag = 'div',
  pattern,
  index,
  className,
  style,
  children,
  ...rest
}: MotionProps) {
  const merged =
    index === undefined ? style : ({ ...style, '--ew-motion-index': index } as CSSProperties);
  return (
    <Tag
      {...rest}
      className={className ? `${motionClass[pattern]} ${className}` : motionClass[pattern]}
      style={merged}
    >
      {children}
    </Tag>
  );
}

export type PresencePhase = 'entering' | 'exiting';

/**
 * Присутність елемента з анімацією зникнення. `open` — джерело правди; `mounted` лише затримує зняття з DOM
 * на тривалість `motion.exit`. Якщо анімація не відбулась (reduced-motion, прихована вкладка) — нічого не ламається.
 */
export function usePresence(open: boolean): { mounted: boolean; phase: PresencePhase } {
  const [mounted, setMounted] = useState(open);
  // Відкриття синхронізуємо під час рендеру (не в ефекті), щоб не було кадру без елемента.
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open) return;
    if (prefersReducedMotion()) {
      setMounted(false);
      return;
    }
    const t = setTimeout(() => setMounted(false), motionDuration.exit);
    return () => clearTimeout(t);
  }, [open]);
  return { mounted: open || mounted, phase: open ? 'entering' : 'exiting' };
}

/**
 * Перехід між сторінками: вміст перемикається одразу, нова сторінка програє `motion.enter`.
 * Стару сторінку не затримуємо — навігація не чекає на анімацію (§10).
 */
export function PageTransition({
  routeKey,
  className,
  children,
}: {
  routeKey: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Motion key={routeKey} pattern="enter" className={className}>
      {children}
    </Motion>
  );
}
