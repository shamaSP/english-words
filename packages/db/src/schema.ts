/**
 * Drizzle-схема = Architecture v1.4 Appendix E baseline DDL (64 таблиці).
 * Отримано `drizzle-kit pull` з БД, на яку застосовано DDL дослівно, з ручними виправленнями дефектів pull:
 * bytea (custom type), порядок колонок у складених PK/FK і opclass індексів (дефолтні, як у DDL).
 * Еквівалентність доводить test/drizzle-parity.test.ts. Зміни — лише через ADR/errata (Arch v1.4 App E.3)
 * і нову міграцію в ./drizzle (без production `drizzle push`).
 */
import {
  pgTable,
  type PgTableExtraConfigValue,
  foreignKey,
  unique,
  check,
  uuid,
  text,
  smallint,
  timestamp,
  bigint,
  uniqueIndex,
  jsonb,
  boolean,
  integer,
  numeric,
  index,
  char,
  date,
  primaryKey,
  doublePrecision,
} from 'drizzle-orm/pg-core';
import { customType } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/** bytea — drizzle-kit pull його не розпізнає; тип 1:1 з DDL (class_join_credentials.token_ciphertext). */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => 'bytea' });

export const userProfiles = pgTable(
  'user_profiles',
  {
    userId: uuid('user_id').primaryKey().notNull(),
    authSubject: text('auth_subject').notNull(),
    username: text().notNull(),
    usernameNorm: text('username_norm').notNull(),
    displayName: text('display_name'),
    birthYear: smallint('birth_year'),
    role: text().notNull(),
    accountStatus: text('account_status').default('active').notNull(),
    teacherStatus: text('teacher_status'),
    profileTimezone: text('profile_timezone').notNull(),
    email: text(),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true, mode: 'string' }),
    lastActiveContextId: uuid('last_active_context_id'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    foreignKey({
      columns: [table.lastActiveContextId, table.userId],
      foreignColumns: [learningContexts.contextId, learningContexts.studentId],
      name: 'fk_user_last_context_owner',
    }),
    unique('user_profiles_auth_subject_key').on(table.authSubject),
    unique('user_profiles_username_norm_key').on(table.usernameNorm),
    check('user_profiles_birth_year_check', sql`(birth_year >= 1900) AND (birth_year <= 2100)`),
    check(
      'user_profiles_role_check',
      sql`role = ANY (ARRAY['student'::text, 'teacher'::text, 'admin'::text])`,
    ),
    check(
      'user_profiles_account_status_check',
      sql`account_status = ANY (ARRAY['active'::text, 'suspended'::text])`,
    ),
    check(
      'user_profiles_teacher_status_check',
      sql`teacher_status = ANY (ARRAY['pending'::text, 'active'::text, 'rejected'::text, 'suspended'::text])`,
    ),
    check(
      'user_profiles_check',
      sql`((role = 'teacher'::text) AND (teacher_status IS NOT NULL)) OR ((role <> 'teacher'::text) AND (teacher_status IS NULL))`,
    ),
  ],
);

export const recoveryMethods = pgTable(
  'recovery_methods',
  {
    recoveryMethodId: uuid('recovery_method_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    methodType: text('method_type').notNull(),
    secretHash: text('secret_hash'),
    verifiedAt: timestamp('verified_at', { withTimezone: true, mode: 'string' }),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'string' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_user_active_recovery_code')
      .using('btree', table.userId.asc().nullsLast())
      .where(
        sql`((method_type = 'recovery_code'::text) AND (used_at IS NULL) AND (revoked_at IS NULL))`,
      ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'recovery_methods_user_id_fkey',
    }).onDelete('restrict'),
    check(
      'recovery_methods_method_type_check',
      sql`method_type = ANY (ARRAY['verified_email'::text, 'recovery_code'::text, 'admin_assisted'::text])`,
    ),
    check(
      'recovery_methods_check',
      sql`((method_type = 'recovery_code'::text) AND (secret_hash IS NOT NULL)) OR (method_type <> 'recovery_code'::text)`,
    ),
  ],
);

export const teacherApplications = pgTable(
  'teacher_applications',
  {
    teacherApplicationId: uuid('teacher_application_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    state: text().notNull(),
    policyVersion: text('policy_version').notNull(),
    evidenceMetadata: jsonb('evidence_metadata').default({}).notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'string' }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    decidedBy: uuid('decided_by'),
    reasonCode: text('reason_code'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_teacher_application_pending')
      .using('btree', table.userId.asc().nullsLast())
      .where(sql`(state = 'pending'::text)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'teacher_applications_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.decidedBy],
      foreignColumns: [userProfiles.userId],
      name: 'teacher_applications_decided_by_fkey',
    }).onDelete('restrict'),
    check(
      'teacher_applications_state_check',
      sql`state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])`,
    ),
  ],
);

export const staffRoleAssignments = pgTable(
  'staff_role_assignments',
  {
    assignmentId: uuid('assignment_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    staffRole: text('staff_role').notNull(),
    status: text().default('active').notNull(),
    grantedBy: uuid('granted_by').notNull(),
    grantedAt: timestamp('granted_at', { withTimezone: true, mode: 'string' }).notNull(),
    revokedBy: uuid('revoked_by'),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    reason: text(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_active_staff_role')
      .using('btree', table.userId.asc().nullsLast(), table.staffRole.asc().nullsLast())
      .where(sql`(status = 'active'::text)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'staff_role_assignments_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.grantedBy],
      foreignColumns: [userProfiles.userId],
      name: 'staff_role_assignments_granted_by_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.revokedBy],
      foreignColumns: [userProfiles.userId],
      name: 'staff_role_assignments_revoked_by_fkey',
    }).onDelete('restrict'),
    check(
      'staff_role_assignments_staff_role_check',
      sql`staff_role = ANY (ARRAY['content_editor'::text, 'content_reviewer'::text, 'content_publisher'::text, 'super_admin'::text])`,
    ),
    check(
      'staff_role_assignments_status_check',
      sql`status = ANY (ARRAY['active'::text, 'revoked'::text])`,
    ),
  ],
);

export const privacyDeletionRequests = pgTable(
  'privacy_deletion_requests',
  {
    deletionRequestId: uuid('deletion_request_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    deletionSubjectHmac: text('deletion_subject_hmac').notNull(),
    policyProfileVersion: text('policy_profile_version').notNull(),
    status: text().notNull(),
    tombstoneObjectRef: text('tombstone_object_ref'),
    requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'string' }).notNull(),
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true, mode: 'string' }),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'privacy_deletion_requests_user_id_fkey',
    }).onDelete('restrict'),
    unique('privacy_deletion_requests_deletion_subject_hmac_key').on(table.deletionSubjectHmac),
    check(
      'privacy_deletion_requests_status_check',
      sql`status = ANY (ARRAY['requested'::text, 'anonymizing'::text, 'tombstone_written'::text, 'completed'::text, 'failed'::text])`,
    ),
  ],
);

export const consentRecords = pgTable(
  'consent_records',
  {
    consentRecordId: uuid('consent_record_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    policyProfileVersion: text('policy_profile_version').notNull(),
    consentScope: text('consent_scope').notNull(),
    status: text().notNull(),
    guardianReference: text('guardian_reference'),
    recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    metadata: jsonb().default({}).notNull(),
  },
  (table) => [
    uniqueIndex('uq_effective_consent_grant')
      .using(
        'btree',
        table.userId.asc().nullsLast(),
        table.policyProfileVersion.asc().nullsLast(),
        table.consentScope.asc().nullsLast(),
      )
      .where(sql`(status = 'granted'::text)`),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'consent_records_user_id_fkey',
    }).onDelete('restrict'),
    check(
      'consent_records_status_check',
      sql`status = ANY (ARRAY['granted'::text, 'revoked'::text, 'expired'::text])`,
    ),
  ],
);

export const classes = pgTable(
  'classes',
  {
    classId: uuid('class_id').primaryKey().notNull(),
    teacherId: uuid('teacher_id').notNull(),
    name: text().notNull(),
    description: text(),
    academicYear: text('academic_year'),
    classTimezone: text('class_timezone').notNull(),
    enrollmentMode: text('enrollment_mode').notNull(),
    enrollmentOpen: boolean('enrollment_open').default(true).notNull(),
    status: text().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.teacherId],
      foreignColumns: [userProfiles.userId],
      name: 'classes_teacher_id_fkey',
    }).onDelete('restrict'),
    check(
      'classes_enrollment_mode_check',
      sql`enrollment_mode = ANY (ARRAY['automatic'::text, 'approval'::text])`,
    ),
    check('classes_status_check', sql`status = ANY (ARRAY['active'::text, 'archived'::text])`),
  ],
);

export const classJoinCredentials = pgTable(
  'class_join_credentials',
  {
    credentialId: uuid('credential_id').primaryKey().notNull(),
    classId: uuid('class_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    tokenFingerprint: text('token_fingerprint').notNull(),
    tokenCiphertext: bytea('token_ciphertext'),
    encryptionKeyVersion: text('encryption_key_version'),
    status: text().notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    revokedBy: uuid('revoked_by'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_class_active_join_credential')
      .using('btree', table.classId.asc().nullsLast())
      .where(sql`(status = 'active'::text)`),
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'class_join_credentials_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [userProfiles.userId],
      name: 'class_join_credentials_created_by_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.revokedBy],
      foreignColumns: [userProfiles.userId],
      name: 'class_join_credentials_revoked_by_fkey',
    }).onDelete('restrict'),
    unique('class_join_credentials_token_hash_key').on(table.tokenHash),
    unique('class_join_credentials_token_fingerprint_key').on(table.tokenFingerprint),
    check(
      'class_join_credentials_status_check',
      sql`status = ANY (ARRAY['active'::text, 'revoked'::text])`,
    ),
    check(
      'class_join_credentials_check',
      sql`((status = 'active'::text) AND (token_ciphertext IS NOT NULL) AND (encryption_key_version IS NOT NULL)) OR ((status = 'revoked'::text) AND (token_ciphertext IS NULL))`,
    ),
  ],
);

export const joinRequests = pgTable(
  'join_requests',
  {
    joinRequestId: uuid('join_request_id').primaryKey().notNull(),
    classId: uuid('class_id').notNull(),
    studentId: uuid('student_id').notNull(),
    credentialId: uuid('credential_id'),
    state: text().notNull(),
    reasonCode: text('reason_code'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    decidedBy: uuid('decided_by'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_student_pending_join_request')
      .using('btree', table.studentId.asc().nullsLast())
      .where(sql`(state = 'pending'::text)`),
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'join_requests_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [userProfiles.userId],
      name: 'join_requests_student_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.credentialId],
      foreignColumns: [classJoinCredentials.credentialId],
      name: 'join_requests_credential_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.decidedBy],
      foreignColumns: [userProfiles.userId],
      name: 'join_requests_decided_by_fkey',
    }).onDelete('restrict'),
    check(
      'join_requests_state_check',
      sql`state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])`,
    ),
  ],
);

export const classMemberships = pgTable(
  'class_memberships',
  {
    membershipId: uuid('membership_id').primaryKey().notNull(),
    classId: uuid('class_id').notNull(),
    studentId: uuid('student_id').notNull(),
    state: text().notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'string' }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    endReason: text('end_reason'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_student_active_real_class')
      .using('btree', table.studentId.asc().nullsLast())
      .where(sql`(state = 'active'::text)`),
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'class_memberships_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [userProfiles.userId],
      name: 'class_memberships_student_id_fkey',
    }).onDelete('restrict'),
    unique('class_memberships_class_id_student_id_key').on(table.classId, table.studentId),
    check(
      'class_memberships_state_check',
      sql`state = ANY (ARRAY['active'::text, 'left'::text, 'removed'::text, 'archived'::text])`,
    ),
  ],
);

export const learningContexts = pgTable(
  'learning_contexts',
  {
    contextId: uuid('context_id').primaryKey().notNull(),
    studentId: uuid('student_id').notNull(),
    contextType: text('context_type').notNull(),
    classId: uuid('class_id'),
    status: text().default('active').notNull(),
    literacyMode: text('literacy_mode').notNull(),
    placementDifficulty: smallint('placement_difficulty').default(1).notNull(),
    openedStage: smallint('opened_stage').default(1).notNull(),
    configVersionId: uuid('config_version_id'),
    privacyPolicyProfileVersion: text('privacy_policy_profile_version'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    uniqueIndex('uq_student_class_context')
      .using('btree', table.studentId.asc().nullsLast(), table.classId.asc().nullsLast())
      .where(sql`(context_type = 'class'::text)`),
    uniqueIndex('uq_student_self_context')
      .using('btree', table.studentId.asc().nullsLast())
      .where(sql`(context_type = 'self'::text)`),
    foreignKey({
      columns: [table.studentId],
      foreignColumns: [userProfiles.userId],
      name: 'learning_contexts_student_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'learning_contexts_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_context_config_version',
    }).onDelete('restrict'),
    unique('uq_context_owner').on(table.contextId, table.studentId),
    check(
      'learning_contexts_context_type_check',
      sql`context_type = ANY (ARRAY['self'::text, 'class'::text])`,
    ),
    check(
      'learning_contexts_status_check',
      sql`status = ANY (ARRAY['active'::text, 'archived'::text, 'consent_limited'::text])`,
    ),
    check(
      'learning_contexts_literacy_mode_check',
      sql`literacy_mode = ANY (ARRAY['pre_reader'::text, 'emerging_reader'::text, 'independent_reader'::text])`,
    ),
    check(
      'learning_contexts_placement_difficulty_check',
      sql`(placement_difficulty >= 1) AND (placement_difficulty <= 4)`,
    ),
    check('learning_contexts_opened_stage_check', sql`(opened_stage >= 1) AND (opened_stage <= 6)`),
    check(
      'learning_contexts_check',
      sql`((context_type = 'self'::text) AND (class_id IS NULL)) OR ((context_type = 'class'::text) AND (class_id IS NOT NULL))`,
    ),
  ],
);

export const categories = pgTable(
  'categories',
  {
    categoryId: uuid('category_id').primaryKey().notNull(),
    slug: text().notNull(),
    nameUk: text('name_uk').notNull(),
    active: boolean().default(true).notNull(),
  },
  (table) => [unique('categories_slug_key').on(table.slug)],
);

export const classLearningSettings = pgTable(
  'class_learning_settings',
  {
    classId: uuid('class_id').primaryKey().notNull(),
    dailyTargetNewItems: smallint('daily_target_new_items').default(10).notNull(),
    maximumStage: smallint('maximum_stage').default(6).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    effectiveAt: timestamp('effective_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedBy: uuid('updated_by').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'class_learning_settings_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.updatedBy],
      foreignColumns: [userProfiles.userId],
      name: 'class_learning_settings_updated_by_fkey',
    }).onDelete('restrict'),
    check(
      'class_learning_settings_daily_target_new_items_check',
      sql`((daily_target_new_items >= 10) AND (daily_target_new_items <= 30)) AND (((daily_target_new_items)::integer % 5) = 0)`,
    ),
    check(
      'class_learning_settings_maximum_stage_check',
      sql`(maximum_stage >= 1) AND (maximum_stage <= 6)`,
    ),
  ],
);

export const contextAccommodations = pgTable(
  'context_accommodations',
  {
    contextId: uuid('context_id').primaryKey().notNull(),
    timerMode: text('timer_mode').default('adaptive').notNull(),
    accessibilityJson: jsonb('accessibility_json').default({}).notNull(),
    setBy: uuid('set_by'),
    source: text().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'context_accommodations_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.setBy],
      foreignColumns: [userProfiles.userId],
      name: 'context_accommodations_set_by_fkey',
    }).onDelete('restrict'),
    check(
      'context_accommodations_timer_mode_check',
      sql`timer_mode = ANY (ARRAY['adaptive'::text, 'extended_x2'::text, 'untimed'::text])`,
    ),
    check(
      'context_accommodations_source_check',
      sql`source = ANY (ARRAY['self'::text, 'teacher'::text, 'admin'::text])`,
    ),
  ],
);

export const lexemes = pgTable('lexemes', {
  lexemeId: uuid('lexeme_id').primaryKey().notNull(),
  englishForm: text('english_form').notNull(),
  normalizedForm: text('normalized_form').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
});

export const senses = pgTable(
  'senses',
  {
    senseId: uuid('sense_id').primaryKey().notNull(),
    lexemeId: uuid('lexeme_id'),
    partOfSpeech: text('part_of_speech'),
    senseKey: text('sense_key').notNull(),
    glossUk: text('gloss_uk').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.lexemeId],
      foreignColumns: [lexemes.lexemeId],
      name: 'senses_lexeme_id_fkey',
    }).onDelete('restrict'),
    unique('senses_sense_key_key').on(table.senseKey),
  ],
);

export const learningItems = pgTable(
  'learning_items',
  {
    learningItemId: uuid('learning_item_id').primaryKey().notNull(),
    senseId: uuid('sense_id'),
    itemType: text('item_type').notNull(),
    active: boolean().default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.senseId],
      foreignColumns: [senses.senseId],
      name: 'learning_items_sense_id_fkey',
    }).onDelete('restrict'),
  ],
);

export const learningItemVersions = pgTable(
  'learning_item_versions',
  {
    contentVersionId: uuid('content_version_id').primaryKey().notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    versionNo: integer('version_no').notNull(),
    contentStatus: text('content_status').notNull(),
    englishForm: text('english_form').notNull(),
    ukrainianMeaning: text('ukrainian_meaning').notNull(),
    learningStageRequired: smallint('learning_stage_required').notNull(),
    cefrLevel: text('cefr_level'),
    difficultyLevel: smallint('difficulty_level').notNull(),
    frequencyRank: integer('frequency_rank'),
    usefulnessScore: numeric('usefulness_score'),
    semanticGroupId: uuid('semantic_group_id'),
    acceptedAnswers: jsonb('accepted_answers').default([]).notNull(),
    acceptedSpellingVariants: jsonb('accepted_spelling_variants').default([]).notNull(),
    patternStructure: jsonb('pattern_structure'),
    grammaticalFrame: jsonb('grammatical_frame'),
    inflectionForms: jsonb('inflection_forms'),
    grammarFeatures: jsonb('grammar_features'),
    register: text(),
    regionalVariant: text('regional_variant'),
    variantGroupId: uuid('variant_group_id'),
    assessmentEligible: boolean('assessment_eligible').default(false).notNull(),
    sourceMetadata: jsonb('source_metadata').default({}).notNull(),
    createdBy: uuid('created_by'),
    lastSubstantiveEditorId: uuid('last_substantive_editor_id'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'string' }),
    publishedBy: uuid('published_by'),
    publishOverrideReason: text('publish_override_reason'),
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    uniqueIndex('uq_learning_item_one_published')
      .using('btree', table.learningItemId.asc().nullsLast())
      .where(sql`(content_status = 'published'::text)`),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'learning_item_versions_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.semanticGroupId],
      foreignColumns: [semanticGroups.semanticGroupId],
      name: 'learning_item_versions_semantic_group_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.createdBy],
      foreignColumns: [userProfiles.userId],
      name: 'learning_item_versions_created_by_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.lastSubstantiveEditorId],
      foreignColumns: [userProfiles.userId],
      name: 'learning_item_versions_last_substantive_editor_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.reviewedBy],
      foreignColumns: [userProfiles.userId],
      name: 'learning_item_versions_reviewed_by_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.publishedBy],
      foreignColumns: [userProfiles.userId],
      name: 'learning_item_versions_published_by_fkey',
    }).onDelete('restrict'),
    unique('learning_item_versions_learning_item_id_version_no_key').on(
      table.learningItemId,
      table.versionNo,
    ),
    check(
      'learning_item_versions_content_status_check',
      sql`content_status = ANY (ARRAY['draft'::text, 'in_review'::text, 'published'::text, 'deprecated'::text])`,
    ),
    check(
      'learning_item_versions_learning_stage_required_check',
      sql`(learning_stage_required >= 1) AND (learning_stage_required <= 6)`,
    ),
    check(
      'learning_item_versions_difficulty_level_check',
      sql`(difficulty_level >= 1) AND (difficulty_level <= 4)`,
    ),
  ],
);

export const semanticGroups = pgTable(
  'semantic_groups',
  {
    semanticGroupId: uuid('semantic_group_id').primaryKey().notNull(),
    code: text().notNull(),
    description: text(),
  },
  (table) => [unique('semantic_groups_code_key').on(table.code)],
);

export const contentAssets = pgTable(
  'content_assets',
  {
    assetId: uuid('asset_id').primaryKey().notNull(),
    assetType: text('asset_type').notNull(),
    storageKey: text('storage_key').notNull(),
    accessMode: text('access_mode').notNull(),
    locale: text(),
    sourceUrl: text('source_url'),
    authorText: text('author_text'),
    licenseType: text('license_type').notNull(),
    licenseEvidence: jsonb('license_evidence').default({}).notNull(),
    altText: text('alt_text'),
    metadata: jsonb().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    unique('content_assets_storage_key_key').on(table.storageKey),
    check(
      'content_assets_asset_type_check',
      sql`asset_type = ANY (ARRAY['image'::text, 'audio'::text, 'other'::text])`,
    ),
    check(
      'content_assets_access_mode_check',
      sql`access_mode = ANY (ARRAY['public'::text, 'private'::text])`,
    ),
  ],
);

export const stageCoreSetVersions = pgTable(
  'stage_core_set_versions',
  {
    coreSetVersionId: uuid('core_set_version_id').primaryKey().notNull(),
    stage: smallint().notNull(),
    versionNo: integer('version_no').notNull(),
    status: text().notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    unique('stage_core_set_versions_stage_version_no_key').on(table.stage, table.versionNo),
    unique('stage_core_set_versions_core_set_version_id_stage_key').on(
      table.coreSetVersionId,
      table.stage,
    ),
    check('stage_core_set_versions_stage_check', sql`(stage >= 1) AND (stage <= 5)`),
    check(
      'stage_core_set_versions_status_check',
      sql`status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text])`,
    ),
  ],
);

export const learningSessions = pgTable(
  'learning_sessions',
  {
    sessionId: uuid('session_id').primaryKey().notNull(),
    userId: uuid('user_id').notNull(),
    contextId: uuid('context_id').notNull(),
    deviceSessionIdentifier: text('device_session_identifier'),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true, mode: 'string' }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    expiredAt: timestamp('expired_at', { withTimezone: true, mode: 'string' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    activeMs: bigint('active_ms', { mode: 'number' }).default(0).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    passiveMs: bigint('passive_ms', { mode: 'number' }).default(0).notNull(),
  },
  (table) => [
    index('ix_learning_sessions_context_time').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.startedAt.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [userProfiles.userId],
      name: 'learning_sessions_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'learning_sessions_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contextId, table.userId],
      foreignColumns: [learningContexts.contextId, learningContexts.studentId],
      name: 'learning_sessions_context_id_user_id_fkey',
    }),
  ],
);

export const learningBlocks = pgTable(
  'learning_blocks',
  {
    blockId: uuid('block_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    blockType: text('block_type').notNull(),
    algorithmVersion: text('algorithm_version').notNull(),
    configVersionId: uuid('config_version_id'),
    selectionSnapshot: jsonb('selection_snapshot').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    presentationSeed: bigint('presentation_seed', { mode: 'number' }),
    state: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'learning_blocks_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_block_config_version',
    }).onDelete('restrict'),
    check(
      'learning_blocks_state_check',
      sql`state = ANY (ARRAY['active'::text, 'completed'::text, 'cancelled'::text])`,
    ),
  ],
);

export const exposureEvents = pgTable(
  'exposure_events',
  {
    exposureEventId: uuid('exposure_event_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    blockId: uuid('block_id'),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    interactionToken: uuid('interaction_token').notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id'),
    modality: text(),
    qualified: boolean().notNull(),
    rejectionReason: text('rejection_reason'),
    eventPayload: jsonb('event_payload').default({}).notNull(),
    serverOccurredAt: timestamp('server_occurred_at', {
      withTimezone: true,
      mode: 'string',
    }).notNull(),
    clientOccurredAt: timestamp('client_occurred_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('ix_exposure_context_item_time').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.learningItemId.asc().nullsLast(),
      table.serverOccurredAt.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'exposure_events_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.blockId],
      foreignColumns: [learningBlocks.blockId],
      name: 'exposure_events_block_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'exposure_events_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'exposure_events_content_version_id_fkey',
    }).onDelete('restrict'),
    unique('exposure_events_interaction_token_key').on(table.interactionToken),
  ],
);

export const assessmentSessions = pgTable(
  'assessment_sessions',
  {
    assessmentSessionId: uuid('assessment_session_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    state: text().notNull(),
    literacyMode: text('literacy_mode').notNull(),
    currentDifficulty: smallint('current_difficulty').notNull(),
    confirmedDifficulty: smallint('confirmed_difficulty').default(0).notNull(),
    consecutiveCorrect: smallint('consecutive_correct').default(0).notNull(),
    totalErrors: smallint('total_errors').default(0).notNull(),
    shownCount: smallint('shown_count').default(0).notNull(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true, mode: 'string' }).notNull(),
    snapshot: jsonb().notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_context_active_assessment')
      .using('btree', table.contextId.asc().nullsLast())
      .where(sql`(state = 'active'::text)`),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'assessment_sessions_context_id_fkey',
    }).onDelete('restrict'),
    check(
      'assessment_sessions_state_check',
      sql`state = ANY (ARRAY['active'::text, 'completed'::text, 'aborted'::text, 'expired'::text])`,
    ),
  ],
);

export const assessmentAnswers = pgTable(
  'assessment_answers',
  {
    assessmentAnswerId: uuid('assessment_answer_id').primaryKey().notNull(),
    assessmentSessionId: uuid('assessment_session_id').notNull(),
    questionToken: uuid('question_token').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    exerciseType: text('exercise_type').notNull(),
    rawAnswer: jsonb('raw_answer'),
    normalizedAnswer: jsonb('normalized_answer'),
    correct: boolean().notNull(),
    timeout: boolean().default(false).notNull(),
    responseTimeMs: integer('response_time_ms'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.assessmentSessionId],
      foreignColumns: [assessmentSessions.assessmentSessionId],
      name: 'assessment_answers_assessment_session_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'assessment_answers_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'assessment_answers_content_version_id_fkey',
    }).onDelete('restrict'),
    unique('assessment_answers_question_token_key').on(table.questionToken),
  ],
);

export const testCycles = pgTable(
  'test_cycles',
  {
    testCycleId: uuid('test_cycle_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    configVersionId: uuid('config_version_id'),
    cycleKind: text('cycle_kind').notNull(),
    state: text().notNull(),
    requiredChannels: jsonb('required_channels').notNull(),
    weakChannels: jsonb('weak_channels').default([]).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    index('ix_test_cycles_context_state').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.state.asc().nullsLast(),
      table.startedAt.asc().nullsLast(),
    ),
    uniqueIndex('uq_active_test_cycle')
      .using('btree', table.contextId.asc().nullsLast(), table.learningItemId.asc().nullsLast())
      .where(sql`(state = 'active'::text)`),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'test_cycles_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'test_cycles_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'test_cycles_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_test_cycle_config_version',
    }).onDelete('restrict'),
    check(
      'test_cycles_cycle_kind_check',
      sql`cycle_kind = ANY (ARRAY['first_test'::text, 'retest'::text, 'recovery_retest'::text])`,
    ),
    check(
      'test_cycles_state_check',
      sql`state = ANY (ARRAY['active'::text, 'passed'::text, 'needs_relearn'::text, 'expired'::text, 'cancelled'::text])`,
    ),
  ],
);

export const practiceReviews = pgTable(
  'practice_reviews',
  {
    practiceReviewId: uuid('practice_review_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    configVersionId: uuid('config_version_id'),
    reviewKind: text('review_kind').notNull(),
    state: text().notNull(),
    activitySnapshot: jsonb('activity_snapshot').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_context_active_practice_review')
      .using('btree', table.contextId.asc().nullsLast())
      .where(sql`(state = 'active'::text)`),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'practice_reviews_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'practice_reviews_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'practice_reviews_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_practice_config_version',
    }).onDelete('restrict'),
    check(
      'practice_reviews_review_kind_check',
      sql`review_kind = ANY (ARRAY['due_review'::text, 'suspect_confirmation'::text, 'yellow_check'::text])`,
    ),
    check(
      'practice_reviews_state_check',
      sql`state = ANY (ARRAY['active'::text, 'completed'::text, 'expired'::text, 'cancelled'::text])`,
    ),
  ],
);

export const answerEvents = pgTable(
  'answer_events',
  {
    answerEventId: uuid('answer_event_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    configVersionId: uuid('config_version_id'),
    testCycleId: uuid('test_cycle_id'),
    practiceReviewId: uuid('practice_review_id'),
    sourceKind: text('source_kind').notNull(),
    questionToken: uuid('question_token').notNull(),
    exerciseType: text('exercise_type').notNull(),
    evidenceChannel: text('evidence_channel'),
    templateId: text('template_id'),
    validatorVersion: integer('validator_version'),
    rawAnswer: jsonb('raw_answer'),
    normalizedAnswer: jsonb('normalized_answer'),
    correctness: text().notNull(),
    timerMode: text('timer_mode').notNull(),
    responseTimeMs: integer('response_time_ms'),
    schedulerVersion: text('scheduler_version'),
    parameterSetVersion: text('parameter_set_version'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    index('ix_answers_context_time').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.createdAt.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'answer_events_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'answer_events_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'answer_events_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.testCycleId],
      foreignColumns: [testCycles.testCycleId],
      name: 'answer_events_test_cycle_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.practiceReviewId],
      foreignColumns: [practiceReviews.practiceReviewId],
      name: 'answer_events_practice_review_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_answer_config_version',
    }).onDelete('restrict'),
    unique('answer_events_question_token_key').on(table.questionToken),
    check(
      'answer_events_source_kind_check',
      sql`source_kind = ANY (ARRAY['test'::text, 'retest'::text, 'practice'::text, 'confirmation'::text, 'recovery_retest'::text])`,
    ),
    check(
      'answer_events_correctness_check',
      sql`correctness = ANY (ARRAY['correct'::text, 'incorrect'::text, 'soft_error'::text, 'timeout'::text])`,
    ),
    check(
      'answer_events_timer_mode_check',
      sql`timer_mode = ANY (ARRAY['adaptive'::text, 'extended_x2'::text, 'untimed'::text])`,
    ),
    check(
      'answer_events_check',
      sql`((source_kind = ANY (ARRAY['test'::text, 'retest'::text, 'recovery_retest'::text])) AND (test_cycle_id IS NOT NULL) AND (practice_review_id IS NULL)) OR ((source_kind = ANY (ARRAY['practice'::text, 'confirmation'::text])) AND (practice_review_id IS NOT NULL) AND (test_cycle_id IS NULL))`,
    ),
  ],
);

export const alphabetUnits = pgTable(
  'alphabet_units',
  {
    alphabetUnitId: uuid('alphabet_unit_id').primaryKey().notNull(),
    canonicalLetter: char('canonical_letter', { length: 1 }).notNull(),
  },
  (table) => [
    unique('alphabet_units_canonical_letter_key').on(table.canonicalLetter),
    check('alphabet_units_canonical_letter_check', sql`canonical_letter ~ '^[A-Z]$'::text`),
  ],
);

export const alphabetUnitVersions = pgTable(
  'alphabet_unit_versions',
  {
    alphabetContentVersionId: uuid('alphabet_content_version_id').primaryKey().notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    versionNo: integer('version_no').notNull(),
    uppercaseForm: char('uppercase_form', { length: 1 }).notNull(),
    lowercaseForm: char('lowercase_form', { length: 1 }).notNull(),
    letterNameAudioAssetId: uuid('letter_name_audio_asset_id'),
    confusableGroupId: text('confusable_group_id'),
    contentStatus: text('content_status').notNull(),
    metadata: jsonb().default({}).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_unit_versions_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.letterNameAudioAssetId],
      foreignColumns: [contentAssets.assetId],
      name: 'alphabet_unit_versions_letter_name_audio_asset_id_fkey',
    }).onDelete('restrict'),
    unique('alphabet_unit_versions_alphabet_unit_id_version_no_key').on(
      table.alphabetUnitId,
      table.versionNo,
    ),
    check(
      'alphabet_unit_versions_content_status_check',
      sql`content_status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text])`,
    ),
  ],
);

export const alphabetSequenceVersions = pgTable(
  'alphabet_sequence_versions',
  {
    alphabetSequenceVersionId: uuid('alphabet_sequence_version_id').primaryKey().notNull(),
    versionNo: integer('version_no').notNull(),
    status: text().notNull(),
    config: jsonb().default({}).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    unique('alphabet_sequence_versions_version_no_key').on(table.versionNo),
    check(
      'alphabet_sequence_versions_status_check',
      sql`status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text])`,
    ),
  ],
);

export const alphabetSessions = pgTable(
  'alphabet_sessions',
  {
    alphabetSessionId: uuid('alphabet_session_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    sessionKind: text('session_kind').notNull(),
    state: text().notNull(),
    snapshot: jsonb().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'alphabet_sessions_context_id_fkey',
    }).onDelete('restrict'),
    check(
      'alphabet_sessions_session_kind_check',
      sql`session_kind = ANY (ARRAY['learn'::text, 'review'::text, 'relearn'::text])`,
    ),
    check(
      'alphabet_sessions_state_check',
      sql`state = ANY (ARRAY['active'::text, 'completed'::text, 'aborted'::text, 'expired'::text])`,
    ),
  ],
);

export const alphabetCheckCycles = pgTable(
  'alphabet_check_cycles',
  {
    alphabetCheckCycleId: uuid('alphabet_check_cycle_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    alphabetContentVersionId: uuid('alphabet_content_version_id').notNull(),
    configVersionId: uuid('config_version_id'),
    requiredChannels: jsonb('required_channels').notNull(),
    weakChannels: jsonb('weak_channels').default([]).notNull(),
    state: text().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    uniqueIndex('uq_alphabet_active_check')
      .using('btree', table.contextId.asc().nullsLast(), table.alphabetUnitId.asc().nullsLast())
      .where(sql`(state = 'active'::text)`),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'alphabet_check_cycles_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_check_cycles_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetContentVersionId],
      foreignColumns: [alphabetUnitVersions.alphabetContentVersionId],
      name: 'alphabet_check_cycles_alphabet_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_alphabet_cycle_config_version',
    }).onDelete('restrict'),
    check(
      'alphabet_check_cycles_state_check',
      sql`state = ANY (ARRAY['active'::text, 'passed'::text, 'needs_relearn'::text, 'expired'::text, 'cancelled'::text])`,
    ),
  ],
);

export const alphabetAnswerEvents = pgTable(
  'alphabet_answer_events',
  {
    alphabetAnswerEventId: uuid('alphabet_answer_event_id').primaryKey().notNull(),
    alphabetSessionId: uuid('alphabet_session_id'),
    alphabetCheckCycleId: uuid('alphabet_check_cycle_id'),
    contextId: uuid('context_id').notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    alphabetContentVersionId: uuid('alphabet_content_version_id').notNull(),
    configVersionId: uuid('config_version_id'),
    questionToken: uuid('question_token').notNull(),
    exerciseType: text('exercise_type').notNull(),
    evidenceChannel: text('evidence_channel'),
    rawAnswer: jsonb('raw_answer'),
    normalizedAnswer: jsonb('normalized_answer'),
    correctness: text().notNull(),
    schedulerVersion: text('scheduler_version'),
    parameterSetVersion: text('parameter_set_version'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.alphabetSessionId],
      foreignColumns: [alphabetSessions.alphabetSessionId],
      name: 'alphabet_answer_events_alphabet_session_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetCheckCycleId],
      foreignColumns: [alphabetCheckCycles.alphabetCheckCycleId],
      name: 'alphabet_answer_events_alphabet_check_cycle_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'alphabet_answer_events_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_answer_events_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetContentVersionId],
      foreignColumns: [alphabetUnitVersions.alphabetContentVersionId],
      name: 'alphabet_answer_events_alphabet_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'fk_alphabet_answer_config_version',
    }).onDelete('restrict'),
    unique('alphabet_answer_events_question_token_key').on(table.questionToken),
    check(
      'alphabet_answer_events_correctness_check',
      sql`correctness = ANY (ARRAY['correct'::text, 'incorrect'::text, 'timeout'::text])`,
    ),
    check(
      'alphabet_answer_events_check',
      sql`(alphabet_session_id IS NOT NULL) <> (alphabet_check_cycle_id IS NOT NULL)`,
    ),
  ],
);

export const configVersions = pgTable(
  'config_versions',
  {
    configVersionId: uuid('config_version_id').primaryKey().notNull(),
    configKey: text('config_key').notNull(),
    versionNo: integer('version_no').notNull(),
    valueJson: jsonb('value_json').notNull(),
    effectiveAt: timestamp('effective_at', { withTimezone: true, mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    unique('config_versions_config_key_version_no_key').on(table.configKey, table.versionNo),
  ],
);

export const domainEvents = pgTable(
  'domain_events',
  {
    eventId: uuid('event_id').primaryKey().notNull(),
    eventType: text('event_type').notNull(),
    schemaVersion: integer('schema_version').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'string' }).notNull(),
    actorKind: text('actor_kind').notNull(),
    actorUserId: uuid('actor_user_id'),
    systemActor: text('system_actor'),
    contextId: uuid('context_id'),
    sessionId: uuid('session_id'),
    idempotencyKey: text('idempotency_key'),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id'),
    correlationId: uuid('correlation_id'),
    causationId: uuid('causation_id'),
    contentVersionId: uuid('content_version_id'),
    configVersionId: uuid('config_version_id'),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersionBefore: bigint('state_version_before', { mode: 'number' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersionAfter: bigint('state_version_after', { mode: 'number' }),
    payload: jsonb().notNull(),
  },
  (table) => [
    index('ix_domain_events_aggregate').using(
      'btree',
      table.aggregateType.asc().nullsLast(),
      table.aggregateId.asc().nullsLast(),
      table.occurredAt.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [userProfiles.userId],
      name: 'domain_events_actor_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'domain_events_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.sessionId],
      foreignColumns: [learningSessions.sessionId],
      name: 'domain_events_session_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'domain_events_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.configVersionId],
      foreignColumns: [configVersions.configVersionId],
      name: 'domain_events_config_version_id_fkey',
    }).onDelete('restrict'),
    check(
      'domain_events_actor_kind_check',
      sql`actor_kind = ANY (ARRAY['user'::text, 'system'::text])`,
    ),
    check(
      'domain_events_check',
      sql`((actor_kind = 'user'::text) AND (actor_user_id IS NOT NULL) AND (system_actor IS NULL)) OR ((actor_kind = 'system'::text) AND (actor_user_id IS NULL) AND (system_actor IS NOT NULL))`,
    ),
  ],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    auditEventId: uuid('audit_event_id').primaryKey().notNull(),
    actorUserId: uuid('actor_user_id'),
    action: text().notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    reasonCode: text('reason_code'),
    requestId: text('request_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'string' }).notNull(),
    beforeJson: jsonb('before_json'),
    afterJson: jsonb('after_json'),
    metadata: jsonb().default({}).notNull(),
  },
  (table) => [
    index('ix_audit_target_time').using(
      'btree',
      table.targetType.asc().nullsLast(),
      table.targetId.asc().nullsLast(),
      table.occurredAt.desc().nullsFirst(),
    ),
    foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [userProfiles.userId],
      name: 'audit_events_actor_user_id_fkey',
    }).onDelete('restrict'),
  ],
);

export const outboxJobs = pgTable(
  'outbox_jobs',
  {
    jobId: uuid('job_id').primaryKey().notNull(),
    jobType: text('job_type').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    status: text().notNull(),
    payload: jsonb().notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true, mode: 'string' }).notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true, mode: 'string' }),
    leaseUntil: timestamp('lease_until', { withTimezone: true, mode: 'string' }),
    claimToken: uuid('claim_token'),
    attempt: integer().default(0).notNull(),
    maxAttempts: integer('max_attempts').default(10).notNull(),
    lastErrorCode: text('last_error_code'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    index('ix_outbox_due').using(
      'btree',
      table.status.asc().nullsLast(),
      table.scheduledAt.asc().nullsLast(),
    ),
    unique('outbox_jobs_dedupe_key_key').on(table.dedupeKey),
    check(
      'outbox_jobs_status_check',
      sql`status = ANY (ARRAY['pending'::text, 'claimed'::text, 'succeeded'::text, 'retry'::text, 'dead_letter'::text])`,
    ),
  ],
);

export const jobRuns = pgTable(
  'job_runs',
  {
    jobRunId: uuid('job_run_id').primaryKey().notNull(),
    jobId: uuid('job_id').notNull(),
    attempt: integer().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'string' }),
    outcome: text(),
    errorCode: text('error_code'),
    summary: jsonb(),
  },
  (table) => [
    foreignKey({
      columns: [table.jobId],
      foreignColumns: [outboxJobs.jobId],
      name: 'job_runs_job_id_fkey',
    }).onDelete('restrict'),
  ],
);

export const pointsLedger = pgTable(
  'points_ledger',
  {
    pointsEventId: uuid('points_event_id').primaryKey().notNull(),
    contextId: uuid('context_id').notNull(),
    classId: uuid('class_id'),
    sourceEventId: uuid('source_event_id').notNull(),
    points: integer().notNull(),
    learningDay: date('learning_day').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'points_ledger_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'points_ledger_class_id_fkey',
    }).onDelete('restrict'),
    unique('points_ledger_source_event_id_key').on(table.sourceEventId),
  ],
);

export const learningItemCategories = pgTable(
  'learning_item_categories',
  {
    contentVersionId: uuid('content_version_id').notNull(),
    categoryId: uuid('category_id').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_item_categories_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.categoryId],
      name: 'learning_item_categories_category_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contentVersionId, table.categoryId],
      name: 'learning_item_categories_pkey',
    }),
  ],
);

export const stageCoreSetItems = pgTable(
  'stage_core_set_items',
  {
    coreSetVersionId: uuid('core_set_version_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.coreSetVersionId],
      foreignColumns: [stageCoreSetVersions.coreSetVersionId],
      name: 'stage_core_set_items_core_set_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'stage_core_set_items_learning_item_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.coreSetVersionId, table.learningItemId],
      name: 'stage_core_set_items_pkey',
    }),
  ],
);

export const contextCategorySelections = pgTable(
  'context_category_selections',
  {
    contextId: uuid('context_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    active: boolean().default(true).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'context_category_selections_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.categoryId],
      name: 'context_category_selections_category_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.categoryId],
      name: 'context_category_selections_pkey',
    }),
  ],
);

export const classCategorySelections = pgTable(
  'class_category_selections',
  {
    classId: uuid('class_id').notNull(),
    categoryId: uuid('category_id').notNull(),
    active: boolean().default(true).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'class_category_selections_class_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.categoryId],
      name: 'class_category_selections_category_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.classId, table.categoryId],
      name: 'class_category_selections_pkey',
    }),
  ],
);

export const learningItemPrerequisites = pgTable(
  'learning_item_prerequisites',
  {
    contentVersionId: uuid('content_version_id').notNull(),
    prerequisiteLearningItemId: uuid('prerequisite_learning_item_id').notNull(),
    requirement: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_item_prerequisites_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.prerequisiteLearningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'learning_item_prerequisites_prerequisite_learning_item_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contentVersionId, table.prerequisiteLearningItemId],
      name: 'learning_item_prerequisites_pkey',
    }),
    check(
      'learning_item_prerequisites_requirement_check',
      sql`requirement = ANY (ARRAY['mandatory'::text, 'recommended'::text])`,
    ),
  ],
);

export const learningItemComponents = pgTable(
  'learning_item_components',
  {
    contentVersionId: uuid('content_version_id').notNull(),
    componentLearningItemId: uuid('component_learning_item_id').notNull(),
    slotKey: text('slot_key').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_item_components_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.componentLearningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'learning_item_components_component_learning_item_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contentVersionId, table.componentLearningItemId, table.slotKey],
      name: 'learning_item_components_pkey',
    }),
  ],
);

export const learningItemVersionAssets = pgTable(
  'learning_item_version_assets',
  {
    contentVersionId: uuid('content_version_id').notNull(),
    assetId: uuid('asset_id').notNull(),
    role: text().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.assetId],
      foreignColumns: [contentAssets.assetId],
      name: 'learning_item_version_assets_asset_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_item_version_assets_content_version_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contentVersionId, table.assetId, table.role],
      name: 'learning_item_version_assets_pkey',
    }),
  ],
);

export const alphabetSequenceItems = pgTable(
  'alphabet_sequence_items',
  {
    alphabetSequenceVersionId: uuid('alphabet_sequence_version_id').notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    orderIndex: smallint('order_index').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.alphabetSequenceVersionId],
      foreignColumns: [alphabetSequenceVersions.alphabetSequenceVersionId],
      name: 'alphabet_sequence_items_alphabet_sequence_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_sequence_items_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.alphabetSequenceVersionId, table.alphabetUnitId],
      name: 'alphabet_sequence_items_pkey',
    }),
    unique('alphabet_sequence_items_alphabet_sequence_version_id_order__key').on(
      table.alphabetSequenceVersionId,
      table.orderIndex,
    ),
  ],
);

export const learningBlockItems = pgTable(
  'learning_block_items',
  {
    blockId: uuid('block_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    contentVersionId: uuid('content_version_id').notNull(),
    position: smallint().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.blockId],
      foreignColumns: [learningBlocks.blockId],
      name: 'learning_block_items_block_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'learning_block_items_learning_item_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_block_items_content_version_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.blockId, table.learningItemId],
      name: 'learning_block_items_pkey',
    }),
  ],
);

export const dailyLearningMetrics = pgTable(
  'daily_learning_metrics',
  {
    contextId: uuid('context_id').notNull(),
    learningDay: date('learning_day').notNull(),
    metricJson: jsonb('metric_json').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'daily_learning_metrics_context_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.learningDay],
      name: 'daily_learning_metrics_pkey',
    }),
  ],
);

export const classDailyMetrics = pgTable(
  'class_daily_metrics',
  {
    classId: uuid('class_id').notNull(),
    learningDay: date('learning_day').notNull(),
    metricJson: jsonb('metric_json').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'class_daily_metrics_class_id_fkey',
    }).onDelete('restrict'),
    primaryKey({ columns: [table.classId, table.learningDay], name: 'class_daily_metrics_pkey' }),
  ],
);

export const stageMetricSnapshots = pgTable(
  'stage_metric_snapshots',
  {
    contextId: uuid('context_id').notNull(),
    stage: smallint().notNull(),
    snapshotAt: timestamp('snapshot_at', { withTimezone: true, mode: 'string' }).notNull(),
    metricJson: jsonb('metric_json').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'stage_metric_snapshots_context_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.stage, table.snapshotAt],
      name: 'stage_metric_snapshots_pkey',
    }),
  ],
);

export const weeklyRankingSnapshots = pgTable(
  'weekly_ranking_snapshots',
  {
    classId: uuid('class_id').notNull(),
    weekStart: timestamp('week_start', { withTimezone: true, mode: 'string' }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'string' }).notNull(),
    rankingJson: jsonb('ranking_json').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.classId],
      foreignColumns: [classes.classId],
      name: 'weekly_ranking_snapshots_class_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.classId, table.weekStart],
      name: 'weekly_ranking_snapshots_pkey',
    }),
  ],
);

export const contextStagePins = pgTable(
  'context_stage_pins',
  {
    contextId: uuid('context_id').notNull(),
    stage: smallint().notNull(),
    stageCoreSetVersionId: uuid('stage_core_set_version_id').notNull(),
    pinnedAt: timestamp('pinned_at', { withTimezone: true, mode: 'string' }).notNull(),
    pinnedByEventId: uuid('pinned_by_event_id'),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'context_stage_pins_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.stageCoreSetVersionId, table.stage],
      foreignColumns: [stageCoreSetVersions.coreSetVersionId, stageCoreSetVersions.stage],
      name: 'context_stage_pins_stage_core_set_version_id_stage_fkey',
    }).onDelete('restrict'),
    primaryKey({ columns: [table.contextId, table.stage], name: 'context_stage_pins_pkey' }),
    check('context_stage_pins_stage_check', sql`(stage >= 1) AND (stage <= 5)`),
  ],
);

export const learningItemTemplateConfigs = pgTable(
  'learning_item_template_configs',
  {
    contentVersionId: uuid('content_version_id').notNull(),
    evidenceChannel: text('evidence_channel').notNull(),
    templateId: text('template_id').notNull(),
    validatorVersion: integer('validator_version').notNull(),
    configJson: jsonb('config_json').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contentVersionId],
      foreignColumns: [learningItemVersions.contentVersionId],
      name: 'learning_item_template_configs_content_version_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.templateId, table.validatorVersion],
      foreignColumns: [validatorDefinitions.templateId, validatorDefinitions.validatorVersion],
      name: 'learning_item_template_config_template_id_validator_versio_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contentVersionId, table.evidenceChannel],
      name: 'learning_item_template_configs_pkey',
    }),
  ],
);

export const testChannelResults = pgTable(
  'test_channel_results',
  {
    testCycleId: uuid('test_cycle_id').notNull(),
    channel: text().notNull(),
    status: text().notNull(),
    passedAt: timestamp('passed_at', { withTimezone: true, mode: 'string' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.testCycleId],
      foreignColumns: [testCycles.testCycleId],
      name: 'test_channel_results_test_cycle_id_fkey',
    }).onDelete('restrict'),
    primaryKey({ columns: [table.testCycleId, table.channel], name: 'test_channel_results_pkey' }),
    check(
      'test_channel_results_status_check',
      sql`status = ANY (ARRAY['pending'::text, 'pass'::text, 'fail'::text])`,
    ),
  ],
);

export const alphabetChannelResults = pgTable(
  'alphabet_channel_results',
  {
    alphabetCheckCycleId: uuid('alphabet_check_cycle_id').notNull(),
    channel: text().notNull(),
    status: text().notNull(),
    passedAt: timestamp('passed_at', { withTimezone: true, mode: 'string' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    foreignKey({
      columns: [table.alphabetCheckCycleId],
      foreignColumns: [alphabetCheckCycles.alphabetCheckCycleId],
      name: 'alphabet_channel_results_alphabet_check_cycle_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.alphabetCheckCycleId, table.channel],
      name: 'alphabet_channel_results_pkey',
    }),
    check(
      'alphabet_channel_results_status_check',
      sql`status = ANY (ARRAY['pending'::text, 'pass'::text, 'fail'::text])`,
    ),
  ],
);

export const alphabetMemoryStates = pgTable(
  'alphabet_memory_states',
  {
    contextId: uuid('context_id').notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    fsrsState: jsonb('fsrs_state').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'string' }).notNull(),
    schedulerVersion: text('scheduler_version').notNull(),
    parameterSetVersion: text('parameter_set_version').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    index('ix_alphabet_due').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.dueAt.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'alphabet_memory_states_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_memory_states_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.alphabetUnitId],
      name: 'alphabet_memory_states_pkey',
    }),
  ],
);

export const validatorDefinitions = pgTable(
  'validator_definitions',
  {
    templateId: text('template_id').notNull(),
    validatorVersion: integer('validator_version').notNull(),
    stage: smallint().notNull(),
    evidenceChannel: text('evidence_channel').notNull(),
    status: text().notNull(),
    schemaJson: jsonb('schema_json').notNull(),
    normalizationProfile: jsonb('normalization_profile').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.templateId, table.validatorVersion],
      name: 'validator_definitions_pkey',
    }),
    check('validator_definitions_stage_check', sql`(stage >= 3) AND (stage <= 6)`),
    check(
      'validator_definitions_status_check',
      sql`status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text])`,
    ),
  ],
);

export const alphabetLetterStates = pgTable(
  'alphabet_letter_states',
  {
    contextId: uuid('context_id').notNull(),
    alphabetUnitId: uuid('alphabet_unit_id').notNull(),
    currentState: text('current_state').notNull(),
    weakChannels: jsonb('weak_channels').default([]).notNull(),
    introducedAt: timestamp('introduced_at', { withTimezone: true, mode: 'string' }),
    knownAt: timestamp('known_at', { withTimezone: true, mode: 'string' }),
    contactCount: integer('contact_count').default(0).notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'alphabet_letter_states_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.alphabetUnitId],
      foreignColumns: [alphabetUnits.alphabetUnitId],
      name: 'alphabet_letter_states_alphabet_unit_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.alphabetUnitId],
      name: 'alphabet_letter_states_pkey',
    }),
    check(
      'alphabet_letter_states_current_state_check',
      sql`current_state = ANY (ARRAY['new'::text, 'learning'::text, 'ready_for_check'::text, 'known'::text, 'review_due'::text, 'relearning'::text])`,
    ),
  ],
);

export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    actorSubject: text('actor_subject').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    routeFingerprint: text('route_fingerprint').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: jsonb('response_body'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  },
  (table) => [
    index('ix_idempotency_expiry').using('btree', table.expiresAt.asc().nullsLast()),
    primaryKey({
      columns: [table.actorSubject, table.idempotencyKey],
      name: 'idempotency_records_pkey',
    }),
  ],
);

export const memoryStates = pgTable(
  'memory_states',
  {
    contextId: uuid('context_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    fsrsState: jsonb('fsrs_state').notNull(),
    difficulty: doublePrecision(),
    stability: doublePrecision(),
    retrievability: doublePrecision(),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'string' }).notNull(),
    lastReviewAt: timestamp('last_review_at', { withTimezone: true, mode: 'string' }),
    schedulerVersion: text('scheduler_version').notNull(),
    parameterSetVersion: text('parameter_set_version').notNull(),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    index('ix_memory_due').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.dueAt.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'memory_states_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'memory_states_learning_item_id_fkey',
    }).onDelete('restrict'),
    primaryKey({ columns: [table.contextId, table.learningItemId], name: 'memory_states_pkey' }),
  ],
);

export const studentWordStates = pgTable(
  'student_word_states',
  {
    contextId: uuid('context_id').notNull(),
    learningItemId: uuid('learning_item_id').notNull(),
    currentState: text('current_state').notNull(),
    masteryScope: text('mastery_scope').default('written').notNull(),
    passedChannels: jsonb('passed_channels').default({}).notNull(),
    weakChannels: jsonb('weak_channels').default([]).notNull(),
    exposureCount: integer('exposure_count').default(0).notNull(),
    exposureByMode: jsonb('exposure_by_mode').default({}).notNull(),
    correctCount: integer('correct_count').default(0).notNull(),
    errorCount: integer('error_count').default(0).notNull(),
    fallCount: integer('fall_count').default(0).notNull(),
    introducedAt: timestamp('introduced_at', { withTimezone: true, mode: 'string' }),
    learnedAt: timestamp('learned_at', { withTimezone: true, mode: 'string' }),
    lastSeen: timestamp('last_seen', { withTimezone: true, mode: 'string' }),
    lastCorrect: timestamp('last_correct', { withTimezone: true, mode: 'string' }),
    lastError: timestamp('last_error', { withTimezone: true, mode: 'string' }),
    queueEnteredAt: timestamp('queue_entered_at', { withTimezone: true, mode: 'string' }),
    // You can use { mode: "bigint" } if numbers are exceeding js number limitations
    stateVersion: bigint('state_version', { mode: 'number' }).default(1).notNull(),
  },
  (table) => [
    index('ix_word_state_context_state').using(
      'btree',
      table.contextId.asc().nullsLast(),
      table.currentState.asc().nullsLast(),
    ),
    foreignKey({
      columns: [table.contextId],
      foreignColumns: [learningContexts.contextId],
      name: 'student_word_states_context_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.learningItemId],
      foreignColumns: [learningItems.learningItemId],
      name: 'student_word_states_learning_item_id_fkey',
    }).onDelete('restrict'),
    primaryKey({
      columns: [table.contextId, table.learningItemId],
      name: 'student_word_states_pkey',
    }),
    check(
      'student_word_states_current_state_check',
      sql`current_state = ANY (ARRAY['new'::text, 'learning'::text, 'ready_for_test'::text, 'green'::text, 'suspect'::text, 'yellow'::text, 'fallen'::text, 'relearning'::text, 'ready_for_retest'::text])`,
    ),
    check(
      'student_word_states_mastery_scope_check',
      sql`mastery_scope = ANY (ARRAY['oral'::text, 'written'::text, 'oral_written'::text])`,
    ),
  ],
);
