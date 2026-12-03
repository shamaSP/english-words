/** Демо-сторінка Catch (/__games/catch): рендер, пауза, керування не ламають логіку. Синтетичні fixtures. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { preflightContentPackage, selectRecallDistractors } from '@ew/learn-runtime';
import { vi } from 'vitest';
import CatchDemo from './CatchDemo';
import { DEMO_GAMEPLAY_DISTRACTORS, DEMO_RECALL_DISTRACTORS, DEMO_TARGETS } from './demo-content';

vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
  width: 390,
  height: 620,
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 390,
  bottom: 620,
  toJSON: () => ({}),
} as DOMRect);

describe('синтетичний контент демо', () => {
  it('проходить preflight Catch (5 item) і має 7 валідних recall-дистракторів', () => {
    expect(preflightContentPackage(DEMO_TARGETS, { count: { exact: 5 } })).toEqual({ ok: true });
    expect(selectRecallDistractors(DEMO_TARGETS, DEMO_RECALL_DISTRACTORS).ok).toBe(true);
    const all = [...DEMO_TARGETS, ...DEMO_GAMEPLAY_DISTRACTORS, ...DEMO_RECALL_DISTRACTORS];
    expect(new Set(all.map((i) => i.english_display_form)).size).toBe(all.length);
  });
});

describe('CatchDemo', () => {
  let rafCallbacks: FrameRequestCallback[] = [];
  beforeEach(() => {
    rafCallbacks = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Прокрутити кадри rAF із кроком 16 мс. */
  const frames = (from: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const cbs = rafCallbacks;
      rafCallbacks = [];
      act(() => cbs.forEach((cb) => cb(from + i * 16)));
    }
  };

  it('показує раунд 1/10 і ціль; після вступу 1200 мс — активна гра з платформою', () => {
    render(<CatchDemo />);
    expect(screen.getByText('Раунд 1/10')).toBeInTheDocument();
    expect(screen.getByText(/Лови (англійський|український) відповідник/)).toBeInTheDocument();
    expect(screen.getByText('Приготуйся…')).toBeInTheDocument();
    // Під час вступу ціль показана в повідомленні, а не під платформою.
    expect(document.querySelectorAll('svg text[font-size="24"]')).toHaveLength(0);
    frames(0, 90); // ~1,4 с
    expect(screen.queryByText('Приготуйся…')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    // Catch §6, §13: слово-ціль 24 LU під платформою (центр рядка 586 LU), у межах 16…374 LU.
    const label = document.querySelector('svg text[font-size="24"]')!;
    expect(label).not.toBeNull();
    expect(label.getAttribute('y')).toBe('586');
    const x = Number(label.getAttribute('x'));
    expect(x).toBeGreaterThanOrEqual(16);
    expect(x).toBeLessThanOrEqual(374);
    // Об'єкти поза сценою обрізаються clipPath (letterbox не показує падаючі слова).
    expect(
      document.querySelector('clipPath[id^="catch-scene-clip"] rect')?.getAttribute('height'),
    ).toBe('620');
  });

  it('пауза зупиняє гру і відновлюється лише кнопкою «Продовжити»', () => {
    render(<CatchDemo />);
    frames(0, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
    frames(100, 2);
    expect(screen.getByRole('dialog', { name: 'Гру призупинено' })).toBeInTheDocument();
    frames(200, 200); // час іде, а вступ не закінчується
    expect(screen.getByText('Приготуйся…')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Продовжити' }));
    frames(5000, 2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('прихована вкладка ставить гру на паузу', () => {
    render(<CatchDemo />);
    frames(0, 2);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    frames(100, 2);
    expect(screen.getByRole('dialog', { name: 'Гру призупинено' })).toBeInTheDocument();
  });

  it('вихід із паузи → «Гру перервано» і повторний старт', () => {
    render(<CatchDemo />);
    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
    frames(0, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Вийти з гри' }));
    frames(100, 2);
    expect(screen.getByText('Гру перервано')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Почати Catch заново' }));
    frames(200, 2);
    expect(screen.getByText('Раунд 1/10')).toBeInTheDocument();
  });

  it('власник 19.11: платформою керує повзунок під полем; дотик до поля нічого не робить', () => {
    // jsdom не має PointerEvent — без нього clientX/pointerType губляться.
    class FakePointerEvent extends MouseEvent {
      pointerType: string;
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerType = init.pointerType ?? 'mouse';
        this.pointerId = init.pointerId ?? 1;
      }
    }
    vi.stubGlobal('PointerEvent', FakePointerEvent);
    // Повзунок — SVG 390 × 64 (getBoundingClientRect вище підмінено лише для HTMLElement).
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 390,
      height: 64,
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 390,
      bottom: 64,
      toJSON: () => ({}),
    } as DOMRect);
    render(<CatchDemo />);
    frames(0, 90);
    const platformX = () =>
      document.querySelector('.catch__stage g[transform^="translate("]')!.getAttribute('transform');
    const slider = screen.getByRole('slider', { name: /Платформа/ });
    expect(slider).not.toBeDisabled();
    expect(slider).toHaveValue('195');
    // Дотик і перетягування пальцем по полю — ігноруються.
    const stage = document.querySelector('.catch__stage')!;
    fireEvent.pointerDown(stage, { pointerType: 'touch', clientX: 20 });
    fireEvent.pointerMove(stage, { pointerType: 'touch', clientX: 20 });
    frames(1500, 3);
    expect(platformX()).toBe('translate(139 0)');
    // Намальований повзунок: тап по доріжці праворуч → платформа біля правого краю (left 278).
    const drawn = document.querySelector('.catch__slider svg')!;
    fireEvent.pointerDown(drawn, { pointerId: 1, clientX: 380 });
    fireEvent.pointerUp(drawn, { pointerId: 1, clientX: 380 });
    frames(1600, 3);
    expect(platformX()).toBe('translate(278 0)');
    // Доступний повзунок (клавіатура/зчитувач) — те саме значення й керування.
    expect(slider).toHaveValue('334');
    fireEvent.change(slider, { target: { value: '56' } });
    frames(1700, 3);
    expect(platformX()).toBe('translate(0 0)');
  });
});
