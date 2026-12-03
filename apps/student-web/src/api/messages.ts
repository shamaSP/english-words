/** Локалізовані повідомлення за машинним кодом (ТЗ §20.18 message_key, §22.2 recoverable_error). */
import type { AuthFailure } from '../auth/port';

export const authMessage: Record<AuthFailure, string> = {
  invalid_credentials: 'Невірний логін або пароль.',
  username_taken: 'Такий логін уже зайнятий. Спробуйте інший.',
  username_invalid: 'Логін: лише латинські літери, цифри та _, від 4 символів.',
  password_weak: 'Пароль занадто простий. Візьміть довший, щонайменше 8 символів.',
  rate_limited: 'Забагато спроб. Зачекайте хвилину й спробуйте ще раз.',
  network: 'Немає зв’язку. Перевірте інтернет і спробуйте ще раз.',
  unknown: 'Щось пішло не так. Спробуйте ще раз.',
};

export function apiMessage(code: string): string {
  switch (code) {
    case 'NETWORK':
      return 'Немає зв’язку. Перевірте інтернет і спробуйте ще раз.';
    case 'UNAUTHENTICATED':
      return 'Сесія завершилася. Увійдіть ще раз.';
    case 'FORBIDDEN':
      return 'Доступ до акаунта обмежено. Зверніться до адміністратора.';
    case 'VALIDATION_ERROR':
      return 'Перевірте введені дані.';
    case 'RATE_LIMITED':
      return 'Забагато спроб. Зачекайте трохи.';
    case 'DEPENDENCY_UNAVAILABLE':
      return 'Сервіс тимчасово недоступний. Спробуйте трохи згодом.';
    default:
      return 'Щось пішло не так. Спробуйте ще раз.';
  }
}

/** Вступ до класу за посиланням (ТЗ §4.2–4.4, ADR-0014). */
export function joinMessage(code: string, reason?: unknown): string {
  switch (code) {
    case 'JOIN_CREDENTIAL_REVOKED':
      return 'Це посилання на клас більше не діє. Попросіть викладача надіслати нове.';
    case 'DUPLICATE_ACTIVE_MEMBERSHIP':
      return 'Ти вже навчаєшся в іншому класі. Перейти до нового класу поки можна лише через викладача.';
    case 'FORBIDDEN':
      return 'Приєднатися до цього класу не вдалося. Зверніться до викладача.';
    case 'STATE_TRANSITION_NOT_ALLOWED':
      return reason === 'class_archived'
        ? 'Цей клас уже завершив навчання.'
        : 'Клас зараз не приймає нових учнів. Зверніться до викладача.';
    default:
      return apiMessage(code);
  }
}

/** ERRATA E-10 / ADR-0008: відновлення доступу recovery-кодом (ТЗ §3.1). Відмова не розкриває, чи існує логін. */
export function recoveryMessage(code: string, reason?: unknown): string {
  if (code === 'VALIDATION_ERROR' && reason === 'recovery_rejected')
    return 'Логін або код відновлення не підходять. Перевірте й спробуйте ще раз.';
  if (code === 'VALIDATION_ERROR' && reason === 'password_rejected')
    return 'Цей пароль не підходить: він занадто простий або відомий зловмисникам. Візьміть інший.';
  if (code === 'RATE_LIMITED') return 'Забагато спроб. Спробуйте через 15 хвилин.';
  return apiMessage(code);
}
