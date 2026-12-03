import { act, renderHook } from '@testing-library/react';
import type { GameContentItem } from '@ew/learn-runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const played: { src: string; onEnded?: () => void }[] = [];
vi.mock('../student/word-media', () => ({
  playWordAudio: (src: string, onEnded?: () => void) => {
    played.push({ src, ...(onEnded ? { onEnded } : {}) });
  },
}));

const spoken: { text: string; lang: string; onend?: (() => void) | null }[] = [];
class FakeUtterance {
  lang = '';
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}
vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
vi.stubGlobal('speechSynthesis', {
  cancel: () => undefined,
  speak: (u: FakeUtterance) => spoken.push(u),
});

const { isGameSoundOn, setGameSoundOn, useCorrectWordAudio, useGameSound } =
  await import('./game-audio');

const item = (id: string, audio: string | null): GameContentItem => ({
  learning_item_id: id,
  sense_id: `s-${id}`,
  english_display_form: id,
  ukrainian_display_form: `ua-${id}`,
  accepted_forms: [],
  pictogram_id: null,
  audio_asset_id: audio,
});
const items = [item('cat', '/media/cat.mp3'), item('dog', '/media/dog.mp3'), item('sun', null)];

beforeEach(() => {
  played.length = 0;
  spoken.length = 0;
  localStorage.clear();
  setGameSoundOn(true);
});

describe('озвучка правильного слова в іграх (власник 18.11)', () => {
  it('say грає англійську озвучку слова; без файлу — англійське слово голосом браузера (en-GB)', () => {
    const { result } = renderHook(() => useCorrectWordAudio(items));
    result.current.say('cat');
    result.current.say('sun');
    result.current.say('unknown');
    expect(played.map((p) => p.src)).toEqual(['/media/cat.mp3']);
    expect(spoken.map((u) => [u.text, u.lang])).toEqual([['sun', 'en-GB']]);
  });

  it('sayAll — слова по черзі, наступне після завершення попереднього', () => {
    const { result } = renderHook(() => useCorrectWordAudio(items));
    result.current.sayAll(['cat', 'sun', 'dog']);
    expect(played.map((p) => p.src)).toEqual(['/media/cat.mp3']);
    played[0]!.onEnded!();
    // «sun» без файлу — голос браузера, далі «dog».
    expect(spoken.map((u) => u.text)).toEqual(['sun']);
    spoken[0]!.onend!();
    expect(played.map((p) => p.src)).toEqual(['/media/cat.mp3', '/media/dog.mp3']);
  });

  it('новий звук обриває попередню послідовність', () => {
    const { result } = renderHook(() => useCorrectWordAudio(items));
    result.current.sayAll(['cat', 'dog']);
    result.current.say('dog');
    played[0]!.onEnded!();
    expect(played.map((p) => p.src)).toEqual(['/media/cat.mp3', '/media/dog.mp3']);
  });

  it('вимкнений звук: нічого не грає, вибір пам’ятає браузер, перемикач оновлюється', () => {
    const { result } = renderHook(() => useCorrectWordAudio(items));
    const toggle = renderHook(() => useGameSound());
    expect(toggle.result.current[0]).toBe(true);
    act(() => toggle.result.current[1](false));
    expect(toggle.result.current[0]).toBe(false);
    expect(localStorage.getItem('ew.games.sound')).toBe('off');
    result.current.say('cat');
    result.current.sayAll(['cat', 'dog']);
    expect(played).toHaveLength(0);
    expect(spoken).toHaveLength(0);
    act(() => setGameSoundOn(true));
    expect(isGameSoundOn()).toBe(true);
  });

  it('вимкнення звуку посеред послідовності зупиняє її', () => {
    const { result } = renderHook(() => useCorrectWordAudio(items));
    result.current.sayAll(['cat', 'dog']);
    setGameSoundOn(false);
    played[0]!.onEnded!();
    expect(played).toHaveLength(1);
  });
});
