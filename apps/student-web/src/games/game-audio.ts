/**
 * Озвучка правильного слова в LEARN-іграх (власник 18.11.2026: «коли в всіх іграх слово правильне воно озвучувалося
 * англійською»; 18.11 22:26: «англійська озвучка має працювати в іграх як при укр слові так і з англ словом, тільки
 * завжди має говорити англійське слово»). Звучить завжди англійська форма правильного слова, незалежно від напрямку
 * (UA→EN чи EN→UA): записана озвучка (`audio_asset_id` = `media.audio_en_url`, Gemini TTS за D-24), а якщо файлу
 * немає (слово ще не озвучене, демо-сторінки) — вбудований голос браузера en-GB (Web Speech API, на пристрої,
 * безкоштовно). Нічого не завантажується й нікуди не надсилається.
 *
 * Миттєвий звук лише в іграх (власник 19.11.2026: «озвучка в іграх має суттєву затримку на старті, її потрібно
 * позбутися… паузи потрібно забрати тільки в іграх»): записи Gemini TTS мають ≈ 0,5 с тиші на початку (виміряно на
 * файлах `content/assets/media/audio/en-GB`), а файл завантажувався лише в момент відповіді. Тому на старті гри
 * озвучку всіх її слів завантажуємо й декодуємо (Web Audio API) і граємо з першого звуку (поріг −40 dB, запас 20 мс),
 * без тиші в кінці. Файли не змінюються: картки та інші екрани грають їх як і раніше. Поки буфер не готовий або без
 * Web Audio — звичайне відтворення файлу.
 *
 * Це фідбек після правильної відповіді, а не стимул показу: факти показів (ADR-0009 §1) AUDIO від нього не отримують.
 * Звук можна вимкнути (Shared Contract: mute); вибір пам'ятає браузер.
 */
import type { GameContentItem } from '@ew/learn-runtime';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { playWordAudio } from '../student/word-media';

const KEY = 'ew.games.sound';

/** Запасний варіант без файлу: вбудований синтез мовлення браузера, англійська. */
function speakEnglish(text: string, onEnded?: () => void): boolean {
  const synth = globalThis.speechSynthesis;
  const Utterance = globalThis.SpeechSynthesisUtterance;
  if (!synth || typeof Utterance !== 'function' || !text.trim()) return false;
  try {
    synth.cancel();
    const u = new Utterance(text);
    u.lang = 'en-GB';
    u.rate = 0.9;
    if (onEnded) {
      u.onend = () => onEnded();
      u.onerror = () => onEnded();
    }
    synth.speak(u);
    return true;
  } catch {
    return false;
  }
}

/** Межі звуку без тиші на краях: поріг −40 dB (0.01), запас 20 мс до і 60 мс після. Чиста функція (тести). */
export function silenceBounds(
  channels: readonly Float32Array[],
  sampleRate: number,
  threshold = 0.01,
): { start: number; end: number } {
  const n = channels[0]?.length ?? 0;
  const loud = (i: number) => channels.some((c) => Math.abs(c[i] ?? 0) > threshold);
  let first = 0;
  while (first < n && !loud(first)) first++;
  if (first >= n) return { start: 0, end: n / sampleRate };
  let last = n - 1;
  while (last > first && !loud(last)) last--;
  return {
    start: Math.max(0, first / sampleRate - 0.02),
    end: Math.min(n / sampleRate, (last + 1) / sampleRate + 0.06),
  };
}

interface Trimmed {
  readonly buffer: AudioBuffer;
  readonly start: number;
  readonly end: number;
}

type AudioCtor = new () => AudioContext;
let ctx: AudioContext | null = null;
function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  const C =
    (globalThis as { AudioContext?: AudioCtor }).AudioContext ??
    (globalThis as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!C) return null;
  try {
    ctx = new C();
  } catch {
    return null;
  }
  return ctx;
}

/** Мобільні браузери дозволяють звук лише після жесту: розблоковуємо першим дотиком/клавішею. */
function unlockOnGesture(): () => void {
  const c = audioContext();
  if (!c || c.state !== 'suspended' || typeof document === 'undefined') return () => undefined;
  const unlock = () => {
    void c.resume().catch(() => undefined);
  };
  const opts = { capture: true, passive: true } as const;
  for (const t of ['pointerdown', 'touchstart', 'keydown'] as const)
    document.addEventListener(t, unlock, opts);
  return () => {
    for (const t of ['pointerdown', 'touchstart', 'keydown'] as const)
      document.removeEventListener(t, unlock, opts);
  };
}

/** url → готовий обрізаний буфер (null — не вдалося, тоді звичайний файл). */
const ready = new Map<string, Trimmed | null>();
const loading = new Set<string>();

/** Завантажити й підготувати озвучку заздалегідь (на старті гри). */
export function preloadWordAudio(url: string): void {
  if (ready.has(url) || loading.has(url)) return;
  const c = audioContext();
  if (!c || typeof fetch !== 'function') return;
  loading.add(url);
  fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((data) => c.decodeAudioData(data))
    .then((buffer) => {
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
        buffer.getChannelData(i),
      );
      ready.set(url, { buffer, ...silenceBounds(channels, buffer.sampleRate) });
    })
    .catch(() => ready.set(url, null))
    .finally(() => loading.delete(url));
}

let source: AudioBufferSourceNode | null = null;
function stopSource() {
  if (!source) return;
  source.onended = null;
  try {
    source.stop();
  } catch {
    // уже зупинено
  }
  source = null;
}

function playTrimmed(t: Trimmed, onEnded?: () => void): boolean {
  const c = audioContext();
  if (!c) return false;
  try {
    if (c.state === 'suspended') void c.resume().catch(() => undefined);
    stopSource();
    const s = c.createBufferSource();
    s.buffer = t.buffer;
    s.connect(c.destination);
    s.onended = () => {
      if (source !== s) return;
      source = null;
      onEnded?.();
    };
    s.start(0, t.start, Math.max(0.05, t.end - t.start));
    source = s;
    return true;
  } catch {
    return false;
  }
}

/** Англійське слово: підготовлений буфер без пауз, інакше файл озвучки, без файлу — синтез браузера. */
function playEnglish(word: SpokenWord, onEnded?: () => void): void {
  globalThis.speechSynthesis?.cancel();
  stopSource();
  if (word.url) {
    const t = ready.get(word.url);
    if (t && playTrimmed(t, onEnded)) return;
    preloadWordAudio(word.url);
    playWordAudio(word.url, onEnded);
  } else if (!speakEnglish(word.text, onEnded)) onEnded?.();
}

interface SpokenWord {
  readonly url: string | null;
  readonly text: string;
}
const listeners = new Set<() => void>();
let memory: boolean | null = null;

/** Чи ввімкнено звук ігор. За замовчуванням — так. */
export function isGameSoundOn(): boolean {
  if (memory !== null) return memory;
  try {
    return globalThis.localStorage?.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setGameSoundOn(on: boolean): void {
  memory = on;
  try {
    globalThis.localStorage?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // сховище недоступне — вибір живе до перезавантаження
  }
  if (!on) {
    stopWordSequence();
    stopSource();
    globalThis.speechSynthesis?.cancel();
  }
  for (const l of listeners) l();
}

export function useGameSound(): readonly [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    isGameSoundOn,
    () => true,
  );
  return [on, setGameSoundOn] as const;
}

/** Номер поточної послідовності: нова послідовність або вимкнення звуку обриває попередню. */
let sequence = 0;
function stopWordSequence() {
  sequence++;
}

/**
 * `say(id)` — озвучити англійське слово одиниці; `sayAll(ids)` — кілька слів по черзі (Word Wheels після SOLVED).
 * Новий запуск зупиняє попередній звук (`playWordAudio`).
 */
export function useCorrectWordAudio(items: readonly GameContentItem[]) {
  const urls = useMemo(() => {
    const m = new Map<string, SpokenWord>();
    for (const i of items)
      m.set(i.learning_item_id, { url: i.audio_asset_id, text: i.english_display_form });
    return m;
  }, [items]);
  // say/sayAll стабільні (цикли кадрів ігор не перезапускаються), а словник слів — актуальний.
  const urlsRef = useRef(urls);
  useEffect(() => {
    urlsRef.current = urls;
    // Озвучка всіх слів гри — заздалегідь, щоб правильне слово прозвучало одразу.
    for (const w of urls.values()) if (w.url) preloadWordAudio(w.url);
  }, [urls]);
  useEffect(() => unlockOnGesture(), []);

  // `fallback` — слово, якого немає в `items` (наступні п'ятірки безкінечних Catch / Pop Rush, D-56).
  const say = useCallback((learningItemId: string, fallback?: GameContentItem) => {
    if (!isGameSoundOn()) return;
    const word =
      urlsRef.current.get(learningItemId) ??
      (fallback
        ? { url: fallback.audio_asset_id, text: fallback.english_display_form }
        : undefined);
    if (!word) return;
    stopWordSequence();
    playEnglish(word);
  }, []);

  const sayAll = useCallback((learningItemIds: readonly string[]) => {
    if (!isGameSoundOn()) return;
    const queue = learningItemIds
      .map((id) => urlsRef.current.get(id))
      .filter((w): w is SpokenWord => !!w);
    stopWordSequence();
    const mine = sequence;
    const next = (k: number) => {
      if (k >= queue.length || mine !== sequence || !isGameSoundOn()) return;
      playEnglish(queue[k]!, () => next(k + 1));
    };
    next(0);
  }, []);

  return { say, sayAll };
}

/**
 * Короткий звуковий відгук на відповідь (власник 02.12 21:11: «додати звук при помилках»; план 1.1).
 * Синтезується Web Audio — без файлів і без платних сервісів (D-01). Підкоряється перемикачу звуку.
 * - `wrong` — два низькі тони вниз (~0,3 с) + вібрація 40 мс, де телефон уміє;
 * - `right` — тихий короткий «дзинь» (лише там, де немає озвучки правильного слова, щоб звуки не накладались).
 */
export function playFeedback(kind: 'wrong' | 'right'): void {
  if (!isGameSoundOn()) return;
  if (kind === 'wrong') {
    try {
      globalThis.navigator?.vibrate?.(40);
    } catch {
      // вібрації немає — не страшно
    }
  }
  const c = audioContext();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  const notes =
    kind === 'wrong'
      ? [
          { f: 330, at: 0, len: 0.13 },
          { f: 220, at: 0.14, len: 0.18 },
        ]
      : [
          { f: 880, at: 0, len: 0.09 },
          { f: 1318.5, at: 0.08, len: 0.16 },
        ];
  const t0 = c.currentTime + 0.01;
  for (const n of notes) {
    try {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = kind === 'wrong' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(n.f, t0 + n.at);
      const peak = kind === 'wrong' ? 0.16 : 0.09;
      gain.gain.setValueAtTime(0.0001, t0 + n.at);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + n.at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.len);
      osc.connect(gain).connect(c.destination);
      osc.start(t0 + n.at);
      osc.stop(t0 + n.at + n.len + 0.02);
    } catch {
      return;
    }
  }
}
