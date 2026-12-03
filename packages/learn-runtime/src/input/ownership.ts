/**
 * Input ownership: керує остання активна modality.
 *
 * Джерела:
 * - Shared Contract v1.0 §9: last active input method owns control; новий method отримує ownership на своїй наступній
 *   валідній input event; зміна modality сама не змінює content, score чи RNG plan; UI controls (Pause, Ready,
 *   Continue…) не трактуються як gameplay input.
 * - GAME-01 Catch Spec v1.5 §5: змішування keyboard velocity і pointer-follow в одному update заборонене;
 *   під час активного touch-drag синтетичні mouse events ігноруються.
 *
 * Модуль не знає про DOM: адаптер у застосунку перетворює PointerEvent/KeyboardEvent на `InputSignal`.
 * Він не має доступу до контенту, рахунку чи RNG, тож зміна modality не може на них вплинути (Shared §9).
 */

/** `pointer` — миша/трекпад (pointerType = mouse або pen); `touch` — дотик. */
export type InputModality = 'keyboard' | 'pointer' | 'touch';

export interface InputSignal {
  readonly modality: InputModality;
  /** `ui` — кнопки й контроли поза ігровою поверхнею; вони ніколи не змінюють ownership. */
  readonly target: 'gameplay' | 'ui';
  /** Для touch: початок і кінець дотику; решта подій — `move`. Для інших modality можна не вказувати. */
  readonly phase?: 'start' | 'move' | 'end';
}

export interface OwnershipDecision {
  /** Чи має гра застосувати цю подію як керування. */
  readonly accepted: boolean;
  /** Ownership щойно перейшов до іншої modality: гра має скинути стан попередньої (напр., утримувані клавіші). */
  readonly ownerChanged: boolean;
  readonly previousOwner: InputModality | null;
}

const IGNORED = (owner: InputModality | null): OwnershipDecision => ({
  accepted: false,
  ownerChanged: false,
  previousOwner: owner,
});

export class InputOwnership {
  private ownerModality: InputModality | null = null;
  private activeTouches = 0;

  get owner(): InputModality | null {
    return this.ownerModality;
  }

  /** Триває активний touch-drag. */
  get touchActive(): boolean {
    return this.activeTouches > 0;
  }

  observe(signal: InputSignal): OwnershipDecision {
    if (signal.target === 'ui') return IGNORED(this.ownerModality);

    if (signal.modality === 'touch') {
      if (signal.phase === 'start') this.activeTouches++;
      else if (signal.phase === 'end') this.activeTouches = Math.max(this.activeTouches - 1, 0);
    } else if (signal.modality === 'pointer' && this.activeTouches > 0) {
      // Синтетичні mouse events під час touch-drag (Catch §5).
      return IGNORED(this.ownerModality);
    }

    const previousOwner = this.ownerModality;
    this.ownerModality = signal.modality;
    return { accepted: true, ownerChanged: previousOwner !== signal.modality, previousOwner };
  }

  /** Новий attempt, втрата фокусу або пауза: ownership і дотики скидаються. */
  reset(): void {
    this.ownerModality = null;
    this.activeTouches = 0;
  }
}
