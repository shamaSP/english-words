/**
 * Спільні блоки оболонки й екранів учня — Design System v1.3 §13–15 з поправками v1.4 (D-16):
 * картка як контейнер логічного блоку (§2.3), тонові заливки навігації (§2.2), кремовий стікер (§2.1).
 * Семантика нативна (§5A.1): <a>/<button>; видиму межу малює PenFrame. Стилі — `blocks.css`.
 */
import {
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { seedFrom } from '../pen.ts';
import { color, radius, type Tint, tint as tintColors } from '../tokens.ts';
import { Text } from './atoms.tsx';
import { PenFrame, useElementSize } from './frame.tsx';
import { type UiArt, uiArt } from './art.tsx';
import { Icon, type IconName } from './icons.tsx';
import { PenCircle, PenFocusRing } from './pen.tsx';

// ---------------------------------------------------------------- Card (контейнер логічного блоку)
/**
 * DS-08 (власник 19.11 11:44: «в інтерфейсах колір і маркер тільки на кнопках»): картки — лише контур ручкою,
 * без тінту й маркера; `tint` лишено в API, але на вигляд картки він більше не впливає.
 */
export function Card({
  tint,
  seed,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { tint?: Tint; seed?: number }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  return (
    <div
      ref={ref}
      {...rest}
      data-tint={tint}
      className={`ew-card${className ? ` ${className}` : ''}`}
    >
      <PenFrame
        size={size}
        seed={seed ?? seedFrom(`card:${className ?? ''}`)}
        radius={radius.card}
        weight={1.35}
      />
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- Sticker (DS v1.4 §2.1)
/** Кремова плашка під піктограму слова на LearningCard. Лише там; без стрічки-«скотчу» (§2.6). */
export function Sticker({
  seed = 71,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { seed?: number }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  return (
    <div ref={ref} {...rest} className={`ew-sticker${className ? ` ${className}` : ''}`}>
      <PenFrame size={size} seed={seed} weight={1.1} />
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- NavCard (навігаційна картка HOME)
type NavCardProps = {
  title: string;
  subtitle?: string;
  tint?: Tint;
  /** Затверджена ілюстрація розділу (ассет). Якщо її ще немає — слот лишається порожнім, без підміни. */
  media?: ReactNode;
  size?: 'large' | 'regular';
  seed?: number;
  /** Короткий лічильник під назвою, видимий на будь-якій ширині (напр. «5 слів чекають перевірки», D-45). */
  badge?: string;
} & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'title' | 'media'>;

export function NavCard({
  title,
  subtitle,
  tint,
  media,
  badge,
  size: variant = 'regular',
  seed,
  className,
  ...rest
}: NavCardProps) {
  const [ref, size] = useElementSize<HTMLAnchorElement>();
  const s = seed ?? seedFrom(`nav:${title}`);
  return (
    <a
      ref={ref}
      {...rest}
      data-tint={tint}
      className={`ew-navcard ew-navcard--${variant} ew-motion-press${className ? ` ${className}` : ''}`}
    >
      {/* HOME (власник 19.11): картки розділів — з маркером кольору розділу, без стрілки.
          25.11 (власник: маркер-заливка 5/10): маркер навскіс, як на хмаринках, а не горизонтальними смугами. */}
      <PenFrame
        size={size}
        seed={s}
        radius={radius.card}
        weight={1.35}
        focusRing
        fill={tint ? tintColors[tint] : undefined}
      />
      {media && <span className="ew-navcard__media">{media}</span>}
      <span className="ew-navcard__text">
        <Text as="span" variant={variant === 'large' ? 'h1' : 'h3'}>
          {title}
        </Text>
        {subtitle && (
          <Text as="span" variant={variant === 'large' ? 'bodyLarge' : 'body'}>
            {subtitle}
          </Text>
        )}
        {badge && <span className="ew-navcard__badge">{badge}</span>}
      </span>
    </a>
  );
}

// ---------------------------------------------------------------- IconButton (кругла кнопка з гліфом)
export function IconButton({
  icon,
  label,
  seed,
  className,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  /** Гліф Pen або кругла іконка з макета (`art:назва`, коло вже намальоване на ній). */
  icon: IconName | `art:${UiArt}`;
  /** Обов'язкова доступна назва: у кнопки немає видимого тексту. */
  label: string;
  seed?: number;
}) {
  const s = seed ?? seedFrom(`icon:${icon}:${label}`);
  if (icon.startsWith('art:')) {
    return (
      <button
        type="button"
        {...rest}
        aria-label={label}
        className={`ew-iconbtn ew-iconbtn--art ew-motion-press${className ? ` ${className}` : ''}`}
      >
        <img src={uiArt[icon.slice(4) as UiArt]} alt="" aria-hidden="true" draggable={false} />
        <svg aria-hidden="true" className="ew-frame" viewBox="0 0 44 44" preserveAspectRatio="none">
          <g className="ew-focus-ring">
            <PenFocusRing x={0} y={0} width={44} height={44} seed={s + 90} />
          </g>
        </svg>
      </button>
    );
  }
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      className={`ew-iconbtn ew-motion-press${className ? ` ${className}` : ''}`}
    >
      <svg aria-hidden="true" className="ew-frame" width={44} height={44} viewBox="0 0 44 44">
        <g className="ew-frame-ink">
          <PenCircle cx={22} cy={22} r={18.5} seed={s} weight={1.5} fill={color.paper} />
        </g>
        <g className="ew-focus-ring">
          <PenFocusRing x={0} y={0} width={44} height={44} seed={s + 90} />
        </g>
      </svg>
      <Icon name={icon as IconName} size={20} seed={s + 5} />
    </button>
  );
}

// ---------------------------------------------------------------- StepDots (ProgressItem, §13)
/**
 * Рядок крапок «скільки з скількох». Заповнена крапка — рукописне коло із заливкою тієї ж форми.
 * Колір не єдиний носій стану (§22): поруч завжди є текстова назва для екранних читачів (`label`).
 */
export function StepDots({
  total,
  filled,
  tone = 'ink',
  label,
  seed = 5,
}: {
  total: number;
  filled: number;
  tone?: 'ink' | 'success';
  label: string;
  seed?: number;
}) {
  const step = 16;
  const ink = tone === 'success' ? color.success : color.ink;
  return (
    <svg
      className="ew-dots"
      role="img"
      aria-label={label}
      width={total * step}
      height={step}
      viewBox={`0 0 ${total * step} ${step}`}
    >
      {Array.from({ length: total }, (_, i) => (
        // motion.pop: заповнені крапки «капають» по черзі (motion.css); стан несе заливка, не анімація
        <g
          key={i}
          className={i < filled ? 'ew-dot ew-dot--on' : 'ew-dot'}
          style={{ ['--ew-dot-i' as string]: i }}
        >
          <PenCircle
            cx={i * step + step / 2}
            cy={step / 2}
            r={5}
            seed={seed + i * 7}
            weight={1.2}
            wobble={0.6}
            color={i < filled ? ink : color.ink}
            fill={i < filled ? ink : undefined}
          />
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- AppShell (T01 MobileBasic / оболонка учня)
export interface AppShellProps {
  /** Wordmark: «Вивчення слів» (DS v1.4 §2.8). */
  wordmark?: string;
  /** Ім'я для привітання; без імені привітання не показуємо. */
  userName?: string | null;
  /** Кнопка «Назад» на внутрішніх сторінках (як на мобільних PNG). */
  onBack?: () => void;
  onHome?: () => void;
  onSettings?: () => void;
  onHelp?: () => void;
  children: ReactNode;
}

export function AppShell({
  wordmark = 'Вивчення слів',
  userName,
  onBack,
  onHome,
  onSettings,
  onHelp,
  children,
}: AppShellProps) {
  return (
    <div className="ew-shell">
      <header className="ew-shell__bar">
        {onBack && (
          <IconButton icon="art:back" label="Назад" onClick={onBack} className="ew-shell__back" />
        )}
        <a
          className="ew-shell__wordmark"
          href="/"
          onClick={(e) => {
            if (!onHome) return;
            e.preventDefault();
            onHome();
          }}
        >
          {wordmark}
        </a>
        <div className="ew-shell__tools">
          {userName && (
            <p className="ew-shell__hello">
              <img src={uiArt.user} alt="" aria-hidden="true" className="ew-shell__avatar" />
              <span className="ew-shell__hello-text">
                Привіт, <strong>{userName}</strong>!
              </span>
            </p>
          )}
          <IconButton icon="art:settings" label="Налаштування" onClick={onSettings} />
          {/* План 1.8: «?» без дії збивав з пантелику — кнопка лише там, де є довідка. */}
          {onHelp && <IconButton icon="art:help" label="Довідка" onClick={onHelp} />}
        </div>
      </header>
      <main className="ew-shell__main">{children}</main>
    </div>
  );
}
