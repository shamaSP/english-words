/**
 * Атоми Design System v1.3 §11 і матриця станів §12. Семантика нативна (§5A.1): <button>, <input>, <label>;
 * видима межа — PenFrame. Кольори станів завжди з нетекстовою/неколірною підказкою (§11 A07, §12.4).
 * Стилі — `atoms.css` (без CSS-рамок, тіней, градієнтів, pill-кнопок — §5).
 */
import { type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, useId } from 'react';
import { seedFrom } from '../pen.ts';
import { color, radius, type Tint, tint as tintColor } from '../tokens.ts';
import { PenFrame, useElementSize } from './frame.tsx';
import { ArtIcon, type UiArt } from './art.tsx';
import { Icon, type IconName } from './icons.tsx';
import {
  PenCircle,
  PenDivider,
  PenFocusRing,
  PenHatch,
  PenPath,
  PenProgressTrack,
  PenRect,
  PenStrike,
} from './pen.tsx';

// ---------------------------------------------------------------- A01 TEXT
export type TextVariant =
  'display' | 'h1' | 'h2' | 'h3' | 'bodyLarge' | 'body' | 'label' | 'micro' | 'numeric';
export type TextTone = 'ink' | 'muted' | 'success' | 'error';

export function Text({
  as: Tag = 'p',
  variant = 'body',
  tone = 'ink',
  children,
  id,
  className,
  lang,
}: {
  as?: 'p' | 'span' | 'h1' | 'h2' | 'h3' | 'div' | 'label';
  variant?: TextVariant;
  tone?: TextTone;
  children: ReactNode;
  id?: string;
  className?: string;
  /** Мова фрагмента (англійське слово в українському інтерфейсі) — для екранних читачів. */
  lang?: string;
}) {
  return (
    <Tag
      id={id}
      lang={lang}
      className={`ew-text ew-text--${variant} ew-tone--${tone}${className ? ` ${className}` : ''}`}
    >
      {children}
    </Tag>
  );
}

// ---------------------------------------------------------------- A04 BUTTON (§12.1)
export type ButtonVariant = 'primary' | 'secondary' | 'destructive';

function glyph(name: IconName | `art:${UiArt}`, ink: string, seed: number) {
  return name.startsWith('art:') ? (
    <ArtIcon name={name.slice(4) as UiArt} size={20} />
  ) : (
    <Icon name={name as IconName} size={18} tone={ink} seed={seed} />
  );
}

export function Button({
  variant = 'primary',
  seed,
  children,
  className,
  tint,
  icon,
  iconEnd,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  seed?: number;
  /** DS v1.4 §2.2: тонова заливка кнопки дії/навігації; стану не несе. */
  tint?: Tint;
  /** Гліф Pen або іконка з макета (`art:назва`). */
  icon?: IconName | `art:${UiArt}`;
  iconEnd?: IconName | `art:${UiArt}`;
}) {
  const [ref, size] = useElementSize<HTMLButtonElement>();
  const s = seed ?? seedFrom(`btn:${typeof children === 'string' ? children : variant}`);
  const ink = variant === 'destructive' ? color.error : color.ink;
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={`ew-btn ew-btn--${variant}${className ? ` ${className}` : ''}`}
    >
      {/* 26.11 (власник: «стилізуй всі кнопки як на головній сторінці»): тонка рамка з заокругленням і «вільний»
          маркер навскіс, як на картках HOME; основна дія без явного тінту — м'ятний маркер. Подвійного контуру
          (SketchChrome) більше немає. */}
      <PenFrame
        size={size}
        seed={s}
        color={ink}
        weight={variant === 'secondary' ? 1.2 : 1.35}
        radius={radius.button}
        fill={
          tint
            ? tintColor[tint]
            : variant === 'primary' && !rest.disabled
              ? tintColor.mint
              : color.paper
        }
        focusRing
      />
      {icon && glyph(icon, ink, s + 3)}
      <span className="ew-btn__label">{children}</span>
      {iconEnd && glyph(iconEnd, ink, s + 5)}
    </button>
  );
}

// ---------------------------------------------------------------- A05 INPUT (§12.2)
export type FieldState = 'default' | 'correct' | 'error';

export function TextField({
  label,
  hint,
  message,
  state = 'default',
  seed,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string;
  /** Повідомлення стану (обов'язкове для error — §12.2 «icon/text cue»). */
  message?: string;
  state?: FieldState;
  seed?: number;
}) {
  const id = useId();
  const inputId = input.id ?? id;
  const msgId = `${inputId}-msg`;
  const hintId = `${inputId}-hint`;
  const [ref, size] = useElementSize<HTMLDivElement>();
  const tone = state === 'error' ? color.error : state === 'correct' ? color.success : color.ink;
  const describedBy =
    [hint ? hintId : null, message ? msgId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`ew-field ew-field--${state}${input.disabled ? ' is-disabled' : ''}`}>
      <label className="ew-text ew-text--label ew-tone--ink" htmlFor={inputId}>
        {label}
      </label>
      {hint && (
        <p id={hintId} className="ew-text ew-text--body ew-tone--muted">
          {hint}
        </p>
      )}
      <div ref={ref} className="ew-field__box">
        <PenFrame
          size={size}
          seed={seed ?? seedFrom(`field:${label}`)}
          color={tone}
          weight={1.4}
          focusRing
        />
        <input
          {...input}
          id={inputId}
          className="ew-field__input"
          aria-invalid={state === 'error' || undefined}
          aria-describedby={describedBy}
        />
        {state !== 'default' && (
          <span className="ew-field__icon">
            <Icon name={state === 'error' ? 'warning' : 'check'} tone={tone} />
          </span>
        )}
      </div>
      {message && (
        <p
          id={msgId}
          className={`ew-text ew-text--body ew-tone--${state === 'error' ? 'error' : state === 'correct' ? 'success' : 'muted'}`}
        >
          {message}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- A06 SELECTION CONTROLS
function ControlMark({
  kind,
  checked,
  seed,
  tone,
}: {
  kind: 'checkbox' | 'radio';
  checked: boolean;
  seed: number;
  tone: string;
}) {
  return (
    <svg
      aria-hidden="true"
      width={22}
      height={22}
      viewBox="-3 -3 26 26"
      className="ew-mark"
      style={{ overflow: 'visible', flex: 'none' }}
    >
      {kind === 'checkbox' ? (
        <>
          <PenRect x={1} y={1} width={18} height={18} seed={seed} color={tone} weight={1.4} />
          {checked && (
            <PenPath
              points={[
                { x: 4.5, y: 10 },
                { x: 8.5, y: 14.5 },
                { x: 16, y: 5 },
              ]}
              seed={seed + 3}
              color={tone}
              weight={2}
            />
          )}
        </>
      ) : (
        <>
          <PenCircle cx={10} cy={10} r={9} seed={seed} color={tone} weight={1.3} />
          {checked && (
            <PenHatch
              shape={{ kind: 'circle', cx: 10, cy: 10, r: 6 }}
              seed={seed + 5}
              spacing={3.2}
              opacity={0.6}
              color={tone}
            />
          )}
        </>
      )}
      <g className="ew-focus-ring">
        <PenFocusRing x={0} y={0} width={20} height={20} seed={seed + 90} />
      </g>
    </svg>
  );
}

export function Checkbox({
  label,
  seed,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; seed?: number }) {
  return <SelectionControl kind="checkbox" label={label} seed={seed} {...input} />;
}

export function Radio({
  label,
  seed,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: ReactNode; seed?: number }) {
  return <SelectionControl kind="radio" label={label} seed={seed} {...input} />;
}

function SelectionControl({
  kind,
  label,
  seed,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  kind: 'checkbox' | 'radio';
  label: ReactNode;
  seed?: number;
}) {
  const checked = Boolean(input.checked ?? input.defaultChecked);
  return (
    <label className={`ew-choice-row${input.disabled ? ' is-disabled' : ''}`}>
      {/* Нативний контрол: клавіатура й скрінрідер (§5A.1); візуально прихований, не display:none. */}
      <input {...input} type={kind} className="ew-visually-hidden" />
      <ControlMark
        kind={kind}
        checked={checked}
        seed={seed ?? seedFrom(`${kind}:${String(label)}`)}
        tone={color.ink}
      />
      <span className="ew-text ew-text--bodyLarge ew-tone--ink">{label}</span>
    </label>
  );
}

/** §12.3 ANSWER OPTION / A06 ChoiceMarker: варіант відповіді. Стан correct/wrong — колір + іконка/закреслення. */
export type ChoiceState = 'default' | 'selected' | 'correct' | 'wrong';

export function ChoiceOption({
  state = 'default',
  seed,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { state?: ChoiceState; seed?: number }) {
  const [ref, size] = useElementSize<HTMLButtonElement>();
  const tone = state === 'correct' ? color.success : state === 'wrong' ? color.error : color.ink;
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={`ew-choice ew-choice--${state}`}
      aria-pressed={state === 'selected' || undefined}
    >
      <PenFrame
        size={size}
        seed={seed ?? seedFrom(`choice:${String(children)}`)}
        color={tone}
        weight={state === 'selected' ? 1.6 : 1.35}
        hatch={state === 'selected'}
        focusRing
      />
      <StruckLabel struck={state === 'wrong'} seed={seed ?? seedFrom(`strike:${String(children)}`)}>
        {children}
      </StruckLabel>
      {(state === 'correct' || state === 'wrong') && (
        <span className="ew-choice__icon">
          <Icon
            name={state === 'correct' ? 'check' : 'cross'}
            tone={tone}
            label={state === 'correct' ? 'правильно' : 'неправильно'}
          />
        </span>
      )}
    </button>
  );
}

/** Закреслення — рукописним PenStrike за фактичною шириною тексту (§8; CSS text-decoration — ідеальна лінія, §5). */
function StruckLabel({
  struck,
  seed,
  children,
}: {
  struck: boolean;
  seed: number;
  children: ReactNode;
}) {
  const [ref, size] = useElementSize<HTMLSpanElement>();
  return (
    <span ref={ref} className={`ew-choice__label${struck ? ' is-struck' : ''}`}>
      {children}
      {struck && size.width > 0 && (
        <svg
          aria-hidden="true"
          width={size.width}
          height={size.height}
          className="ew-strike"
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            overflow: 'visible',
            pointerEvents: 'none',
          }}
        >
          <PenStrike x={0} y={size.height / 2 + 1} width={size.width} seed={seed} />
        </svg>
      )}
    </span>
  );
}

// ---------------------------------------------------------------- A07 STATUS MARKER (§12.4)
export type Status = 'success' | 'error' | 'warning' | 'info';

export function StatusMarker({ status, children }: { status: Status; children: ReactNode }) {
  const tone = {
    success: color.success,
    error: color.error,
    warning: color.warning,
    info: color.ink,
  }[status];
  const icon = ({ success: 'check', error: 'cross', warning: 'warning', info: 'warning' } as const)[
    status
  ];
  return (
    <p className={`ew-status ew-status--${status}`} role={status === 'error' ? 'alert' : 'status'}>
      <Icon name={icon} tone={tone} />
      <span
        className="ew-text ew-text--body"
        style={{ color: status === 'warning' ? color.ink : tone }}
      >
        {children}
      </span>
    </p>
  );
}

// ---------------------------------------------------------------- A10 DIVIDER
export function Divider({ seed = 3 }: { seed?: number }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  return (
    <div ref={ref} className="ew-divider" role="separator">
      {size.width > 0 && (
        <svg
          aria-hidden="true"
          width={size.width}
          height={6}
          style={{ overflow: 'visible', display: 'block' }}
        >
          <PenDivider x1={0} x2={size.width} y={3} seed={seed} />
        </svg>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- A11 PROGRESS MARKER
export function ProgressMarker({
  value,
  label,
  seed = 21,
}: {
  value: number;
  label: string;
  seed?: number;
}) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const v = Math.max(0, Math.min(1, value));
  return (
    <div
      ref={ref}
      className="ew-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
    >
      {size.width > 0 && (
        <svg
          aria-hidden="true"
          width={size.width}
          height={12}
          style={{ overflow: 'visible', display: 'block' }}
        >
          <PenProgressTrack x={1} y={2} width={size.width - 2} height={8} value={v} seed={seed} />
        </svg>
      )}
    </div>
  );
}
