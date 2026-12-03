/**
 * Синтетичні дані для перегляду екранів учня (`/__ui-kit/app`). Жодних реальних даних дітей (CLAUDE.md).
 * Форма даних — те, що екран отримує пропсами; рішення про стан (замок, кількість слів, листки) приймає сервер.
 */
import { createElement } from 'react';
import { demoPictogram } from './art';
import { GAMES } from './catalog';
import type { LearningBlock } from '@ew/contracts/learning';
import { PREVIEW_WORDS } from './preview-words';
import dictionaryIpa from '../../../../content/enrichment/stage1/dictionary.transcriptions.json';
import { WordPictogram } from './word-media';
import type { GamesData, HomeData, LearnData, TestsData } from './types';

export const home: HomeData = {
  userName: 'Максим',
  newToday: 10, // ТЗ v1.2 §8.4: платформний default — 10 нових на learning day
  greenLeaves: 14,
  classInfo: { name: '9-А', teacherName: 'Марія Шевченко' },
};

export const learn: LearnData = {
  newToday: 10,
  parts: [
    { label: 'Частина 1 з 2', total: 5, done: 1 },
    { label: 'Частина 2 з 2', total: 5, done: 0 },
  ],
  card: {
    en: 'apple',
    transcription: '/ˈæpl/',
    uk: 'яблуко',
    // синтетичний перегляд: піктограма з затвердженого 02_LEARN; у продукті — ассет контенту слова
    pictogram: createElement('img', { src: demoPictogram, alt: '', className: 'st-learn__pict' }),
  },
};

/** Статика `/media/…` відносно бази застосунку (у production — `/`, у знімку перегляду — `./`). */
const media = (path: string) => `${import.meta.env.BASE_URL}${path}`;

/**
 * Блок для перегляду гортання карток і LEARN-сесії: 5 справжніх слів Stage 1 з піктограмами й озвучкою
 * і 24 дистрактори ігор (preview-words.ts). Учнівських даних тут немає.
 */
const blockId = '0192f000-0000-7000-8000-00000000b10c';
export const previewBlock: LearningBlock = {
  block_id: blockId,
  context_id: '0192f000-0000-7000-8000-00000000c0de',
  state: 'active',
  algorithm_version: 'preview',
  created_at: '2026-11-14T10:00:00.000Z',
  items: PREVIEW_WORDS.slice(0, 5).map(([id, version, en, uk, image, audioEn, audioUk], i) => ({
    learning_item_id: id,
    content_version_id: version,
    position: i + 1,
    english_form: en,
    ukrainian_meaning: uk,
    gloss_uk: null,
    // D-42: словникова транскрипція з того самого файлу, що йде в БД (N-43)
    transcription: (dictionaryIpa.words as Record<string, string>)[en] ?? null,
    categories: ['animals'],
    card_interaction_token: version,
    media: {
      image_url: media(image),
      audio_en_url: media(audioEn),
      audio_uk_url: audioUk ? media(audioUk) : null,
    },
  })),
  game_distractors: PREVIEW_WORDS.slice(5).map(([id, , en, uk, image, audioEn, audioUk]) => ({
    learning_item_id: id,
    english_form: en,
    ukrainian_meaning: uk,
    media: {
      image_url: media(image),
      audio_en_url: media(audioEn),
      audio_uk_url: audioUk ? media(audioUk) : null,
    },
  })),
};
export const learnCards: NonNullable<LearnData['card']>[] = previewBlock.items.map((w) => ({
  en: w.english_form,
  uk: w.ukrainian_meaning,
  transcription: w.transcription ?? undefined,
  pictogram: createElement(WordPictogram, {
    src: w.media.image_url ?? '',
    className: 'st-learn__pict',
  }),
}));
export const learnAudio: string[] = previewBlock.items.map((w) => w.media.audio_en_url ?? '');

export const tests: TestsData = {
  tests: [
    {
      id: 'find-english',
      title: 'Знайди англійське',
      description: 'Бачиш українське слово й обираєш правильний англійський варіант із 4.',
      score: 8,
      total: 10,
      done: true,
    },
    {
      id: 'find-translation',
      title: 'Знайди переклад',
      description: 'Бачиш англійське слово й обираєш правильний український переклад із 4.',
      score: 7,
      total: 10,
      done: true,
    },
    {
      id: 'by-picture',
      title: 'Впізнай за картинкою',
      description: 'Бачиш піктограму й обираєш правильне англійське слово із 4.',
      score: 9,
      total: 10,
      done: true,
    },
    {
      id: 'no-mistake',
      title: 'Без помилки',
      description: 'Із двох схожих написань англійського слова потрібно вибрати правильне.',
      score: 5,
      total: 10,
      done: true,
    },
    {
      id: 'listen-write',
      title: 'Почуй і напиши',
      description: 'Слухаєш англійське слово й сам вводиш його український переклад.',
      score: 8,
      total: 10,
      done: true,
    },
    {
      id: 'recall-english',
      title: 'Згадай англійською',
      description: 'Бачиш українське слово й сам пишеш англійське без готових варіантів.',
      score: 7,
      total: 10,
      done: true,
    },
  ],
  // V-01, рішення власника 11.11.2026: наступний набір — 10 слів, двома частинами по 5 (як на LEARN).
  more: {
    count: 10,
    parts: [5, 5],
    locked: true,
    reason: 'Пройди всі 6 тестів, щоб відкрити наступний набір із 10 нових слів.',
  },
};

export const games: GamesData = GAMES;
