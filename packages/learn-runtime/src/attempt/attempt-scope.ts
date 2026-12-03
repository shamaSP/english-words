/**
 * Захист від «застарілих» колбеків попереднього attempt.
 *
 * Джерела: GAME-04 Platform Jump Spec v1.0 §9 («жоден delayed callback/animation попередньої сесії не може змінити
 * новий attempt; production використовує attempt/session token або еквівалентне cancellation ownership»);
 * GAME-05 Word Wheels Spec v1.0 §11 («жоден stale pointer/timer callback попереднього attempt не може вплинути на новий»);
 * Shared Contract v1.0 §6: кожна спроба — новий attempt_id і новий seed.
 */

export interface AttemptToken {
  readonly epoch: number;
  readonly attemptId: string;
}

export class AttemptScope {
  private current: AttemptToken | null = null;
  private counter = 0;

  /** Почати новий attempt; усі токени попереднього стають недійсними. */
  begin(attemptId: string): AttemptToken {
    if (!attemptId) throw new RangeError('attemptId is required');
    if (this.current?.attemptId === attemptId) {
      throw new RangeError('each attempt needs a new attempt_id (Shared §6)');
    }
    this.counter++;
    this.current = { epoch: this.counter, attemptId };
    return this.current;
  }

  /** Завершити або скасувати поточний attempt (abandoned, вихід із гри). */
  end(): void {
    this.current = null;
  }

  get active(): AttemptToken | null {
    return this.current;
  }

  isCurrent(token: AttemptToken): boolean {
    return this.current !== null && this.current.epoch === token.epoch;
  }

  /**
   * Обгорнути колбек (таймер, анімацію, обробник pointer) так, щоб він спрацював лише в межах свого attempt.
   * Повертає `undefined`, якщо attempt уже не поточний.
   */
  bind<A extends unknown[], R>(
    token: AttemptToken,
    fn: (...args: A) => R,
  ): (...args: A) => R | undefined {
    return (...args: A) => (this.isCurrent(token) ? fn(...args) : undefined);
  }
}
