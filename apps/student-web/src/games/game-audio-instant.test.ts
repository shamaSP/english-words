/** Миттєва озвучка в іграх (власник 19.11.2026): передзавантаження і відтворення без тиші на початку. */
import { renderHook, waitFor } from '@testing-library/react';
import type { GameContentItem } from '@ew/learn-runtime';
import { afterAll, describe, expect, it, vi } from 'vitest';

const fileFallback: string[] = [];
vi.mock('../student/word-media', () => ({
  playWordAudio: (src: string) => fileFallback.push(src),
}));

// Штучний запис: 0,5 с тиші, 0,4 с звуку, 0,3 с тиші (8 кГц).
const SR = 8000;
const samples = new Float32Array(Math.round(1.2 * SR));
for (let i = Math.round(0.5 * SR); i < Math.round(0.9 * SR); i++)
  samples[i] = 0.3 * Math.sin(i / 3);

const started: { offset: number; duration: number }[] = [];
class FakeCtx {
  state = 'running';
  destination = {};
  resume = () => Promise.resolve();
  decodeAudioData = () =>
    Promise.resolve({
      numberOfChannels: 1,
      sampleRate: SR,
      getChannelData: () => samples,
    });
  createBufferSource() {
    return {
      buffer: null,
      onended: null as null | (() => void),
      connect: () => undefined,
      stop: () => undefined,
      start: (_when: number, offset: number, duration: number) =>
        started.push({ offset, duration }),
    };
  }
}
vi.stubGlobal('AudioContext', FakeCtx);
const fetched: string[] = [];
vi.stubGlobal('fetch', (url: string) => {
  fetched.push(url);
  return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) });
});
afterAll(() => vi.unstubAllGlobals());

const { silenceBounds, useCorrectWordAudio, setGameSoundOn } = await import('./game-audio');

const item = (id: string, audio: string | null): GameContentItem => ({
  learning_item_id: id,
  sense_id: `s-${id}`,
  english_display_form: id,
  ukrainian_display_form: `ua-${id}`,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: audio,
});

describe('миттєва озвучка в іграх', () => {
  it('silenceBounds: звук від 0,5 с (−20 мс запасу) до 0,9 с (+60 мс)', () => {
    const b = silenceBounds([samples], SR);
    expect(b.start).toBeGreaterThan(0.47);
    expect(b.start).toBeLessThan(0.49);
    expect(b.end).toBeGreaterThan(0.95);
    expect(b.end).toBeLessThan(0.97);
    // Суцільна тиша — без обрізання.
    expect(silenceBounds([new Float32Array(800)], SR)).toEqual({ start: 0, end: 0.1 });
  });

  it('на старті гри озвучка слів завантажується заздалегідь; правильне слово грає з першого звуку', async () => {
    setGameSoundOn(true);
    const { result } = renderHook(() =>
      useCorrectWordAudio([item('cat', '/media/cat.mp3'), item('dog', '/media/dog.mp3')]),
    );
    expect(fetched).toEqual(['/media/cat.mp3', '/media/dog.mp3']);
    // Дати декодуванню завершитись.
    await waitFor(async () => {
      started.length = 0;
      result.current.say('cat');
      expect(started).toHaveLength(1);
    });
    expect(started[0]!.offset).toBeCloseTo(0.48, 2);
    expect(started[0]!.duration).toBeLessThan(0.5);
  });
});
