/** Демо-сторінка Pop Rush (/__games/pop-rush): preview, HUD, tap, пауза. Синтетичні fixtures. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import PopRushDemo, { POP_RUSH_DEMO_CONTENT, PopRushGame } from './PopRushDemo';

const played: string[] = [];
vi.mock('../../student/word-media', () => ({
  playWordAudio: (src: string) => played.push(src),
}));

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

describe('PopRushDemo', () => {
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

  const frames = (from: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const cbs = rafCallbacks;
      rafCallbacks = [];
      act(() => cbs.forEach((cb) => cb(from + i * 16)));
    }
  };

  it('preview 1 s без плашок, потім активна ціль із плашками, таймером слова 8,0 → менше і шкалою сили (§4.1, §11, D-32)', () => {
    render(<PopRushDemo />);
    frames(0, 40);
    expect(screen.getByText('Ціль 1/10', { exact: false })).toBeInTheDocument();
    expect(
      screen.queryAllByRole('button').filter((b) => b.classList.contains('pop__plaque')),
    ).toHaveLength(0);
    frames(640, 40); // > 1000 мс
    const plaques = document.querySelectorAll('.pop__plaque');
    expect(plaques.length).toBeGreaterThan(0);
    expect(screen.getByText(/^[0-7],\d с$/)).toBeInTheDocument();
    expect(screen.getByText('сила')).toBeInTheDocument();
  });

  it('tap по плашці дає фідбек «+4 с» або «−3 с» (§8, D-32)', () => {
    render(<PopRushDemo />);
    frames(0, 80);
    const plaque = document.querySelector('.pop__plaque')!;
    fireEvent.pointerDown(plaque);
    frames(1280, 2);
    expect(screen.getByText(/^(\+4 с|−3 с)$/)).toBeInTheDocument();
  });

  it('пауза зупиняє гру; «Вийти з гри» до 10/10 → «Коло не завершено» (§12.1)', () => {
    render(<PopRushDemo />);
    frames(0, 80);
    fireEvent.click(screen.getByRole('button', { name: 'Пауза' }));
    frames(1280, 2);
    expect(screen.getByRole('dialog', { name: 'Гру призупинено' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вийти з гри' }));
    frames(1400, 2);
    expect(screen.getByText('Коло не завершено')).toBeInTheDocument();
  });

  it('правильне натискання озвучує слово-ціль англійською, неправильне — ні (власник 18.11)', () => {
    played.length = 0;
    const content = {
      ...POP_RUSH_DEMO_CONTENT,
      targets: POP_RUSH_DEMO_CONTENT.targets.map((t) => ({
        ...t,
        audio_asset_id: `/media/${t.learning_item_id}.mp3`,
      })),
    };
    render(<PopRushGame content={content} />);
    frames(0, 80);
    let t = 1280;
    for (let k = 0; k < 12; k++) {
      document.querySelectorAll('.pop__plaque').forEach((p) => fireEvent.pointerDown(p));
      frames(t, 10);
      t += 160;
    }
    // Неправильні плашки теж бувають словами блоку (зі своєю озвучкою), тож звучить рівно одне слово — ціль першої
    // сесії (seed випадковий, тож ціль визначаємо за першим звуком).
    expect(played.length).toBeGreaterThan(0);
    expect(new Set(played).size).toBe(1);
    expect(content.targets.map((x) => x.audio_asset_id)).toContain(played[0]);
  });
});
