/**
 * `interaction_token` ігрового факту (ADR-0009 §1, INV-020): одноразовий ідентифікатор контакту.
 *
 * ADR-0009 §1 каже «видається сервером при старті раунду/сесії», але в Arch v1.4 Appendix F немає операції видачі
 * (прогалина `N-??`, записана 12.11). Тому — той самий підхід, що для карток знайомства в `main` (#59,
 * `cardInteractionToken`): токен детермінований від того, що однозначно визначає контакт, і сервер перевіряє його тією
 * самою функцією. Новий attempt_id (UUID на кожну спробу, Shared §6) дає нові токени; повтор того самого факту —
 * той самий токен, тож UNIQUE (INV-020) відкидає дубль.
 */
import { sha256 } from '../prng/sha256';

export function gameInteractionToken(input: {
  readonly blockId: string;
  readonly gameId: string;
  readonly attemptId: string;
  readonly sourceIndex: number;
  readonly learningItemId: string;
}): string {
  const s = `game:v1:${input.blockId}:${input.gameId}:${input.attemptId}:${input.sourceIndex}:${input.learningItemId}`;
  const d = sha256(new TextEncoder().encode(s)).slice(0, 16);
  d[6] = (d[6]! & 0x0f) | 0x80;
  d[8] = (d[8]! & 0x3f) | 0x80;
  const h = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
