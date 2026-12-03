import { z } from 'zod';
import { Timestamp, Uuid } from './common.ts';

/**
 * ERRATA E-10 / ADR-0008: відновлення доступу учня recovery-кодом (ТЗ v1.2 §3.1, INV-039; ADR-0004 п. 2).
 * Відкритий код існує лише у відповіді, яка його видала; у БД — тільки hash (`recovery_methods.secret_hash`).
 */

/** Формат коду для показу: 26 символів Crockford Base32 групами по 4 (`packages/auth/recovery.ts`). */
export const RecoveryCode = z
  .string()
  .regex(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{1,4}){6}$/);

/** `POST /api/v1/me/recovery-code` — тіло порожнє: код генерує сервер. */
export const IssueRecoveryCodeRequest = z.object({}).strict();
export type IssueRecoveryCodeRequest = z.infer<typeof IssueRecoveryCodeRequest>;

/**
 * Відповідь видачі. `recovery_code` — `null` при повторі з тим самим Idempotency-Key: відкритий код не зберігається
 * ніде, тож повтор не може його показати (ТЗ §3.1 «DB зберігає лише hash»); клієнт видає новий код новим ключем.
 */
export const RecoveryCodeIssued = z
  .object({
    recovery_method_id: Uuid,
    created_at: Timestamp,
    recovery_code: RecoveryCode.nullable(),
  })
  .strict();
export type RecoveryCodeIssued = z.infer<typeof RecoveryCodeIssued>;

/** `POST /api/v1/recovery/redeem` — публічна операція (без сесії). */
export const RedeemRecoveryCodeRequest = z
  .object({
    // Технічні межі довжини (захист від зловживань); формат username перевіряє сервер (Arch §11.1).
    username: z.string().trim().min(1).max(64),
    recovery_code: z.string().min(1).max(64),
    // Політику складності пароля застосовує провайдер (ADR-0004); тут — лише межі довжини.
    new_password: z.string().min(8).max(128),
  })
  .strict();
export type RedeemRecoveryCodeRequest = z.infer<typeof RedeemRecoveryCodeRequest>;

/**
 * Успіх: пароль змінено, інші сесії завершено; старий код використано, видано новий (показати один раз).
 * `null` — новий код видати не вдалося (паралельна видача); учень видає його після входу.
 */
export const RecoveryRedeemed = z.object({ recovery_code: RecoveryCode.nullable() }).strict();
export type RecoveryRedeemed = z.infer<typeof RecoveryRedeemed>;
