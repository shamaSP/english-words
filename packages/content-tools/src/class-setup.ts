/**
 * Службове створення класу (D-40, ADR-0014): штатних екранів адміністратора й створення класу ще немає, тож перший клас
 * задає власник через workflow «Class setup» — так само, як службова публікація контенту (D-22).
 *
 * Генерує один SQL-скрипт (одна транзакція psql), ідемпотентний (детерміновані UUID v5, ON CONFLICT DO NOTHING):
 *  1) підтверджує викладача (ТЗ §3.2: Pending → Active; рішення адміністратора = власника), подія TEACHER_APPLICATION_DECIDED;
 *  2) категорія класу й прив'язка до неї вже опублікованих слів основної бази (ТЗ §4.1 «активні тематичні категорії»);
 *  3) клас, class_learning_settings, class_category_selections, подія CLASS_CREATED;
 *  4) за наявності ключа — перше посилання-запрошення (лише hash, fingerprint і ciphertext; ТЗ §4.2).
 * Кожен крок пише audit_events з причиною.
 */
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { uuidV5 } from './seed-stage1.ts';

export interface ClassConfig {
  readonly class_key: string;
  readonly name: string;
  readonly description: string | null;
  readonly academic_year: string | null;
  readonly teacher_display_name: string;
  readonly enrollment_mode: 'automatic' | 'approval';
  readonly category: { readonly slug: string; readonly name_uk: string };
  readonly existing_words: readonly { readonly en: string; readonly pos: string }[];
}

/** Конфіг у файлі: слова можна взяти з іншого конфігу (`words_from`) — кілька груп з однією базою (Д-11, Д-21). */
type ClassConfigFile = Omit<ClassConfig, 'existing_words'> & {
  readonly existing_words?: ClassConfig['existing_words'];
  readonly words_from?: string;
};

export async function loadClassConfig(root: string, path: string): Promise<ClassConfig> {
  const raw = JSON.parse(await readFile(join(root, path), 'utf8')) as ClassConfigFile;
  if (raw.existing_words) return raw as ClassConfig;
  if (!raw.words_from) throw new Error(`${path}: existing_words or words_from is required`);
  const base = await loadClassConfig(root, raw.words_from);
  if (base.category.slug !== raw.category.slug)
    throw new Error(`${path}: words_from must use the same category`);
  return { ...raw, existing_words: base.existing_words };
}

export interface JoinCredentialSeed {
  readonly credentialId: string;
  readonly tokenHash: string;
  readonly tokenFingerprint: string;
  readonly ciphertextB64: string;
  readonly keyVersion: string;
}

/**
 * Профіль викладача для вже створеного акаунта Clerk (власник 26.11 20:54: «зразу реєструй мене як викладача») —
 * той самий рядок, що створює `POST /api/v1/me` (ADR-0007): role teacher, Pending + заявка; підтвердження — крок 1.
 */
export interface TeacherBootstrap {
  /** UUIDv7 (контракт UserProfile.user_id); повторний запуск не створює дубля — UNIQUE auth_subject. */
  readonly userId: string;
  readonly authSubject: string;
  readonly timezone: string;
}

export interface ClassSetupOptions {
  readonly teacherUsername: string;
  readonly bootstrap?: TeacherBootstrap | null;
  readonly reason: string;
  readonly now: string;
  readonly credential: JoinCredentialSeed | null;
}

/**
 * Посилання-запрошення в тому самому форматі, що й у Worker'і (packages/application/src/classroom/join-token.ts):
 * hash = SHA-256 hex, fingerprint = SHA-256(`fp:v1:` ‖ token)[0..24], ciphertext = AES-256-GCM iv(12) ‖ ct ‖ tag(16).
 */
export function joinCredentialSeed(
  keyB64: string,
  token: string,
  credentialId: string,
): JoinCredentialSeed {
  const key = Buffer.from(keyB64.trim(), 'base64');
  if (key.length !== 32) throw new Error('join key must be 32 bytes (base64)');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(token, 'utf8'), c.final()]);
  return {
    credentialId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    tokenFingerprint: createHash('sha256').update(`fp:v1:${token}`).digest('hex').slice(0, 24),
    ciphertextB64: Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64'),
    keyVersion: 'v1',
  };
}

const q = (s: string | null | undefined) =>
  s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`;
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

export const classIdFor = (c: Pick<ClassConfig, 'class_key'>) => uuidV5(`class:${c.class_key}`);
export const categoryIdFor = (slug: string) => uuidV5(`category:${slug}`);

export function classSetupSql(cfg: ClassConfig, opt: ClassSetupOptions): string {
  if (!opt.reason.trim()) throw new Error('class-setup: reason is required (audit)');
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(opt.teacherUsername))
    throw new Error('class-setup: invalid teacher username');
  const classId = classIdFor(cfg);
  const catId = categoryIdFor(cfg.category.slug);
  const at = q(opt.now);
  const who = `lower(${q(opt.teacherUsername)})`;
  const digest = createHash('sha256')
    .update(JSON.stringify([cfg, opt.teacherUsername]))
    .digest('hex')
    .slice(0, 16);
  const audit = (step: string) => q(uuidV5(`audit:class-setup:${cfg.class_key}:${step}:${digest}`));
  const meta = (extra: Record<string, unknown>) =>
    j({ reason: opt.reason, class_key: cfg.class_key, ...extra });
  const words = cfg.existing_words
    .map((w) => `(${q(w.en.toLowerCase())}, ${q(w.pos)})`)
    .join(',\n    ');

  const out: string[] = [];
  out.push(`BEGIN;`);
  if (opt.bootstrap) {
    if (!/^user_[A-Za-z0-9]{10,64}$/.test(opt.bootstrap.authSubject))
      throw new Error('class-setup: invalid Clerk user id');
    const uid = q(opt.bootstrap.userId);
    out.push(`WITH p AS (
  INSERT INTO user_profiles (user_id, auth_subject, username, username_norm, display_name, birth_year, role,
    teacher_status, profile_timezone, created_at, updated_at)
  VALUES (${uid}, ${q(opt.bootstrap.authSubject)}, ${q(opt.teacherUsername)}, ${who}, ${q(cfg.teacher_display_name)}, NULL,
    'teacher', 'pending', ${q(opt.bootstrap.timezone)}, ${at}, ${at})
  ON CONFLICT DO NOTHING
  RETURNING user_id),
 ta AS (
  INSERT INTO teacher_applications (teacher_application_id, user_id, state, policy_version, submitted_at)
  SELECT ${q(uuidV5(`teacher-application:bootstrap:${opt.bootstrap.authSubject}`))}, user_id, 'pending',
    'teacher-application-v1', ${at} FROM p
  RETURNING 1)
INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
SELECT ${q(uuidV5(`audit:bootstrap:${opt.bootstrap.authSubject}`))}, NULL, 'teacher.ops_registered', 'user', p.user_id,
  'OPS_OWNER_APPROVED', ${at}, ${meta({ teacher_username: opt.teacherUsername })}
FROM p ON CONFLICT DO NOTHING;`);
  }
  out.push(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_profiles WHERE username_norm = ${who} AND role = 'teacher'
                  AND deleted_at IS NULL AND anonymized_at IS NULL AND account_status = 'active') THEN
    RAISE EXCEPTION 'class-setup: teacher % not found — спершу зареєструйтеся за посиланням викладача', ${q(opt.teacherUsername)};
  END IF;
END $$;`);

  // 1) Викладач: Pending → Active (ТЗ §3.2), заявка → approved; ім'я для вивіски класу, якщо не вказано.
  out.push(`WITH t AS (
  SELECT user_id, teacher_status FROM user_profiles WHERE username_norm = ${who} AND role = 'teacher'),
 up AS (
  UPDATE user_profiles p SET teacher_status = 'active', display_name = COALESCE(p.display_name, ${q(cfg.teacher_display_name)}),
    state_version = p.state_version + 1, updated_at = ${at}
  FROM t WHERE p.user_id = t.user_id AND (p.teacher_status <> 'active' OR p.display_name IS NULL)
  RETURNING p.user_id, t.teacher_status AS from_status),
 ap AS (
  UPDATE teacher_applications a SET state = 'approved', decided_at = ${at}, reason_code = 'OPS_OWNER_APPROVED',
    state_version = a.state_version + 1
  FROM t WHERE a.user_id = t.user_id AND a.state = 'pending'
  RETURNING a.teacher_application_id, a.user_id, a.policy_version),
 ev AS (
  INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, system_actor, aggregate_type,
    aggregate_id, payload)
  SELECT ${q(uuidV5(`event:class-setup:${cfg.class_key}:teacher:${digest}`))}, 'TEACHER_APPLICATION_DECIDED', 1, ${at}, 'system',
    'ops:class-setup', 'teacher_application', ap.teacher_application_id,
    jsonb_build_object('application_id', ap.teacher_application_id, 'user_id', ap.user_id, 'decision', 'approved',
                       'policy_version', ap.policy_version, 'reason_code', 'OPS_OWNER_APPROVED')
  FROM ap LIMIT 1
  ON CONFLICT DO NOTHING RETURNING 1)
INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
SELECT ${audit('teacher')}, NULL, 'teacher.ops_approved', 'user', up.user_id, 'OPS_OWNER_APPROVED', ${at},
  ${meta({ teacher_username: opt.teacherUsername })} || jsonb_build_object('from_status', up.from_status)
FROM up LIMIT 1
ON CONFLICT DO NOTHING;`);

  // 2) Категорія класу і вже опубліковані слова основної бази (без нової версії контенту — CONFLICTS N-41).
  out.push(`INSERT INTO categories (category_id, slug, name_uk) VALUES (${q(catId)}, ${q(cfg.category.slug)}, ${q(cfg.category.name_uk)})
ON CONFLICT DO NOTHING;`);
  if (cfg.existing_words.length) {
    out.push(`INSERT INTO learning_item_categories (content_version_id, category_id)
SELECT v.content_version_id, ${q(catId)}::uuid
  FROM learning_item_versions v
  JOIN learning_items i ON i.learning_item_id = v.learning_item_id AND i.active
  JOIN senses se ON se.sense_id = i.sense_id
 WHERE v.content_status = 'published'
   AND (lower(v.english_form), se.part_of_speech) IN (VALUES
    ${words})
ON CONFLICT DO NOTHING;`);
  }

  // 3) Клас (ТЗ §4.1): часовий пояс — з профілю викладача; вступ автоматичний.
  out.push(`WITH t AS (
  SELECT user_id, profile_timezone FROM user_profiles WHERE username_norm = ${who} AND role = 'teacher'),
 k AS (
  INSERT INTO classes (class_id, teacher_id, name, description, academic_year, class_timezone, enrollment_mode,
    enrollment_open, status, created_at, updated_at)
  SELECT ${q(classId)}, t.user_id, ${q(cfg.name)}, ${q(cfg.description)}, ${q(cfg.academic_year)}, t.profile_timezone,
    ${q(cfg.enrollment_mode)}, true, 'active', ${at}, ${at} FROM t
  ON CONFLICT DO NOTHING
  RETURNING class_id, teacher_id),
 s AS (
  INSERT INTO class_learning_settings (class_id, effective_at, updated_by)
  SELECT class_id, ${at}, teacher_id FROM k ON CONFLICT DO NOTHING RETURNING 1),
 ev AS (
  INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, system_actor, aggregate_type,
    aggregate_id, state_version_after, payload)
  SELECT ${q(uuidV5(`event:class-setup:${cfg.class_key}:class`))}, 'CLASS_CREATED', 1, ${at}, 'system', 'ops:class-setup',
    'class', k.class_id, 1,
    jsonb_build_object('class_id', k.class_id, 'teacher_id', k.teacher_id,
      'config_snapshot', ${j({ name: cfg.name, enrollment_mode: cfg.enrollment_mode, categories: [cfg.category.slug], daily_target_new_items: 10, maximum_stage: 6 })})
  FROM k RETURNING 1)
INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
SELECT ${audit('class')}, NULL, 'class.ops_created', 'class', k.class_id, 'OPS_CLASS_SETUP', ${at}, ${meta({ name: cfg.name })}
FROM k ON CONFLICT DO NOTHING;`);
  out.push(`INSERT INTO class_category_selections (class_id, category_id)
SELECT ${q(classId)}, ${q(catId)} WHERE EXISTS (SELECT 1 FROM classes WHERE class_id = ${q(classId)})
ON CONFLICT DO NOTHING;`);

  // 4) Перше посилання-запрошення — лише якщо активного ще немає (одне active на клас, ТЗ §4.2).
  if (opt.credential) {
    const c = opt.credential;
    out.push(`WITH k AS (
  SELECT class_id, teacher_id FROM classes WHERE class_id = ${q(classId)}
     AND NOT EXISTS (SELECT 1 FROM class_join_credentials WHERE class_id = ${q(classId)} AND status = 'active')),
 ins AS (
  INSERT INTO class_join_credentials (credential_id, class_id, token_hash, token_fingerprint, token_ciphertext,
    encryption_key_version, status, created_by, created_at)
  SELECT ${q(c.credentialId)}, k.class_id, ${q(c.tokenHash)}, ${q(c.tokenFingerprint)}, decode(${q(c.ciphertextB64)}, 'base64'),
    ${q(c.keyVersion)}, 'active', k.teacher_id, ${at} FROM k
  RETURNING credential_id, class_id),
 ev AS (
  INSERT INTO domain_events (event_id, event_type, schema_version, occurred_at, actor_kind, system_actor, aggregate_type,
    aggregate_id, payload)
  SELECT ${q(uuidV5(`event:class-setup:${cfg.class_key}:credential:${c.credentialId}`))}, 'JOIN_CREDENTIAL_ROTATED', 1, ${at},
    'system', 'ops:class-setup', 'class', ins.class_id,
    jsonb_build_object('class_id', ins.class_id, 'old_credential_id', NULL, 'new_credential_id', ins.credential_id)
  FROM ins RETURNING 1)
INSERT INTO audit_events (audit_event_id, actor_user_id, action, target_type, target_id, reason_code, occurred_at, metadata)
SELECT ${q(uuidV5(`audit:class-setup:${cfg.class_key}:credential:${c.credentialId}`))}, NULL, 'class.join_credential_rotated',
  'class', ins.class_id, 'OPS_CLASS_SETUP', ${at}, ${meta({ new_credential_id: c.credentialId })}
FROM ins ON CONFLICT DO NOTHING;`);
  }
  out.push(`COMMIT;`);
  return out.join('\n\n') + '\n';
}

/** Підсумок після запуску (для журналу workflow; без токенів і персональних даних, крім логіна викладача). */
export function classSetupSummarySql(cfg: ClassConfig, teacherUsername: string): string {
  const classId = classIdFor(cfg);
  return `SELECT k.name AS class, t.username AS teacher, t.teacher_status,
  (SELECT count(*) FROM class_memberships m WHERE m.class_id = k.class_id AND m.state = 'active') AS students,
  (SELECT count(DISTINCT v.learning_item_id) FROM class_category_selections cs
     JOIN learning_item_categories lc ON lc.category_id = cs.category_id
     JOIN learning_item_versions v ON v.content_version_id = lc.content_version_id AND v.content_status = 'published'
    WHERE cs.class_id = k.class_id AND cs.active) AS words,
  (SELECT count(*) FROM class_join_credentials j WHERE j.class_id = k.class_id AND j.status = 'active') AS active_links
FROM classes k JOIN user_profiles t ON t.user_id = k.teacher_id
WHERE k.class_id = ${q(classId)} AND t.username_norm = lower(${q(teacherUsername)});
`;
}
