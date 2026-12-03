/**
 * Синтетичний контент для внутрішньої демо-сторінки Catch (CLAUDE.md: без реальних даних дітей — лише синтетичні
 * fixtures). Не є опублікованим словником і не проходить контент-pipeline. Піктограми — схвалені pen-піктограми словника
 * (`demo-pictograms.ts`), тож за Catch §6.2 / Pop Rush §9.1 частина об'єктів падає картинкою. Тут вони не
 * перемальовуються й не генеруються.
 */
import type { GameContentItem } from '@ew/learn-runtime';
import { DEMO_PICTOGRAMS } from './demo-pictograms';

const item = (id: string, en: string, uk: string): GameContentItem => ({
  learning_item_id: `demo-${id}`,
  sense_id: `demo-sense-${id}`,
  english_display_form: en,
  ukrainian_display_form: uk,
  accepted_forms: [
    { lang: 'en', value: en },
    { lang: 'uk', value: uk },
  ],
  pictogram_id: DEMO_PICTOGRAMS[en] ?? null,
  audio_asset_id: null,
});

/** 5 слів «сесії». */
export const DEMO_TARGETS: readonly GameContentItem[] = [
  item('cat', 'cat', 'кіт'),
  item('dog', 'dog', 'собака'),
  item('sun', 'sun', 'сонце'),
  item('tree', 'tree', 'дерево'),
  item('house', 'house', 'будинок'),
];

/** Падаючі дистрактори (Catch §2.2). */
export const DEMO_GAMEPLAY_DISTRACTORS: readonly GameContentItem[] = [
  item('apple', 'apple', 'яблуко'),
  item('ball', 'ball', "м'яч"),
  item('bird', 'bird', 'птах'),
  item('book', 'book', 'книга'),
  item('fish', 'fish', 'риба'),
  item('milk', 'milk', 'молоко'),
  item('chair', 'chair', 'стілець'),
  item('window', 'window', 'вікно'),
];

/** Recall-дистрактори поза сесією (Catch §10.1). */
export const DEMO_RECALL_DISTRACTORS: readonly GameContentItem[] = [
  item('car', 'car', 'автомобіль'),
  item('cup', 'cup', 'чашка'),
  item('door', 'door', 'двері'),
  item('hat', 'hat', 'капелюх'),
  item('moon', 'moon', 'місяць'),
  item('bread', 'bread', 'хліб'),
  item('shoe', 'shoe', 'черевик'),
];
