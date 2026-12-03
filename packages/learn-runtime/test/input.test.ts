/** Input ownership (Shared Contract v1.0 §9; GAME-01 Catch Spec v1.5 §5) і AttemptScope (GAME-04 §9, GAME-05 §11). */
import { describe, expect, it } from 'vitest';
import { AttemptScope, InputOwnership } from '../src/index';

describe('InputOwnership', () => {
  it('спочатку власника немає; перша gameplay-подія його призначає', () => {
    const input = new InputOwnership();
    expect(input.owner).toBeNull();
    expect(input.observe({ modality: 'keyboard', target: 'gameplay' })).toEqual({
      accepted: true,
      ownerChanged: true,
      previousOwner: null,
    });
    expect(input.owner).toBe('keyboard');
  });

  it('ownership переходить лише на наступній події іншої modality й повідомляє про зміну', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'keyboard', target: 'gameplay' });
    expect(input.observe({ modality: 'keyboard', target: 'gameplay' }).ownerChanged).toBe(false);
    const switched = input.observe({ modality: 'pointer', target: 'gameplay' });
    expect(switched).toEqual({ accepted: true, ownerChanged: true, previousOwner: 'keyboard' });
    expect(input.owner).toBe('pointer');
  });

  it('UI-контроли не є gameplay input і не змінюють ownership', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'keyboard', target: 'gameplay' });
    expect(input.observe({ modality: 'pointer', target: 'ui' }).accepted).toBe(false);
    expect(input.owner).toBe('keyboard');
  });

  it('під час touch-drag синтетичні mouse events ігноруються (Catch §5)', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'start' });
    expect(input.touchActive).toBe(true);
    expect(input.observe({ modality: 'pointer', target: 'gameplay' }).accepted).toBe(false);
    expect(input.owner).toBe('touch');
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'move' });
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'end' });
    expect(input.touchActive).toBe(false);
    expect(input.observe({ modality: 'pointer', target: 'gameplay' }).accepted).toBe(true);
    expect(input.owner).toBe('pointer');
  });

  it('клавіатура під час дотику забирає ownership (це не синтетична подія)', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'start' });
    expect(input.observe({ modality: 'keyboard', target: 'gameplay' }).ownerChanged).toBe(true);
    expect(input.owner).toBe('keyboard');
  });

  it('мультитач: touch активний, поки не завершено всі дотики; зайвий end не робить лічильник відʼємним', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'start' });
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'start' });
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'end' });
    expect(input.touchActive).toBe(true);
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'end' });
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'end' });
    expect(input.touchActive).toBe(false);
  });

  it('reset скидає власника й дотики', () => {
    const input = new InputOwnership();
    input.observe({ modality: 'touch', target: 'gameplay', phase: 'start' });
    input.reset();
    expect(input.owner).toBeNull();
    expect(input.touchActive).toBe(false);
  });
});

describe('AttemptScope', () => {
  it('колбек попереднього attempt не спрацьовує в новому', () => {
    const scope = new AttemptScope();
    const calls: string[] = [];
    const first = scope.begin('a1');
    const stale = scope.bind(first, (x: string) => calls.push(`a1:${x}`));
    stale('before');
    const second = scope.begin('a2');
    const fresh = scope.bind(second, (x: string) => calls.push(`a2:${x}`));
    expect(stale('after')).toBeUndefined();
    fresh('now');
    expect(calls).toEqual(['a1:before', 'a2:now']);
    expect(scope.isCurrent(first)).toBe(false);
    expect(scope.isCurrent(second)).toBe(true);
  });

  it('end() робить усі токени недійсними', () => {
    const scope = new AttemptScope();
    const t = scope.begin('a1');
    scope.end();
    expect(scope.active).toBeNull();
    expect(scope.isCurrent(t)).toBe(false);
  });

  it('новий attempt вимагає нового attempt_id (Shared §6)', () => {
    const scope = new AttemptScope();
    scope.begin('a1');
    expect(() => scope.begin('a1')).toThrow(RangeError);
    expect(() => scope.begin('')).toThrow(RangeError);
  });
});
