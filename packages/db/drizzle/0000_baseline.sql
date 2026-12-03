CREATE TABLE "alphabet_answer_events" (
	"alphabet_answer_event_id" uuid PRIMARY KEY NOT NULL,
	"alphabet_session_id" uuid,
	"alphabet_check_cycle_id" uuid,
	"context_id" uuid NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"alphabet_content_version_id" uuid NOT NULL,
	"config_version_id" uuid,
	"question_token" uuid NOT NULL,
	"exercise_type" text NOT NULL,
	"evidence_channel" text,
	"raw_answer" jsonb,
	"normalized_answer" jsonb,
	"correctness" text NOT NULL,
	"scheduler_version" text,
	"parameter_set_version" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "alphabet_answer_events_question_token_key" UNIQUE("question_token"),
	CONSTRAINT "alphabet_answer_events_correctness_check" CHECK (correctness = ANY (ARRAY['correct'::text, 'incorrect'::text, 'timeout'::text])),
	CONSTRAINT "alphabet_answer_events_check" CHECK ((alphabet_session_id IS NOT NULL) <> (alphabet_check_cycle_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "alphabet_channel_results" (
	"alphabet_check_cycle_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"passed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "alphabet_channel_results_pkey" PRIMARY KEY("alphabet_check_cycle_id","channel"),
	CONSTRAINT "alphabet_channel_results_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'pass'::text, 'fail'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_check_cycles" (
	"alphabet_check_cycle_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"alphabet_content_version_id" uuid NOT NULL,
	"config_version_id" uuid,
	"required_channels" jsonb NOT NULL,
	"weak_channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"state" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "alphabet_check_cycles_state_check" CHECK (state = ANY (ARRAY['active'::text, 'passed'::text, 'needs_relearn'::text, 'expired'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_letter_states" (
	"context_id" uuid NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"current_state" text NOT NULL,
	"weak_channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"introduced_at" timestamp with time zone,
	"known_at" timestamp with time zone,
	"contact_count" integer DEFAULT 0 NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "alphabet_letter_states_pkey" PRIMARY KEY("context_id","alphabet_unit_id"),
	CONSTRAINT "alphabet_letter_states_current_state_check" CHECK (current_state = ANY (ARRAY['new'::text, 'learning'::text, 'ready_for_check'::text, 'known'::text, 'review_due'::text, 'relearning'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_memory_states" (
	"context_id" uuid NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"fsrs_state" jsonb NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"scheduler_version" text NOT NULL,
	"parameter_set_version" text NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "alphabet_memory_states_pkey" PRIMARY KEY("context_id","alphabet_unit_id")
);
--> statement-breakpoint
CREATE TABLE "alphabet_sequence_items" (
	"alphabet_sequence_version_id" uuid NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"order_index" smallint NOT NULL,
	CONSTRAINT "alphabet_sequence_items_pkey" PRIMARY KEY("alphabet_sequence_version_id","alphabet_unit_id"),
	CONSTRAINT "alphabet_sequence_items_alphabet_sequence_version_id_order__key" UNIQUE("alphabet_sequence_version_id","order_index")
);
--> statement-breakpoint
CREATE TABLE "alphabet_sequence_versions" (
	"alphabet_sequence_version_id" uuid PRIMARY KEY NOT NULL,
	"version_no" integer NOT NULL,
	"status" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "alphabet_sequence_versions_version_no_key" UNIQUE("version_no"),
	CONSTRAINT "alphabet_sequence_versions_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_sessions" (
	"alphabet_session_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"session_kind" text NOT NULL,
	"state" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "alphabet_sessions_session_kind_check" CHECK (session_kind = ANY (ARRAY['learn'::text, 'review'::text, 'relearn'::text])),
	CONSTRAINT "alphabet_sessions_state_check" CHECK (state = ANY (ARRAY['active'::text, 'completed'::text, 'aborted'::text, 'expired'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_unit_versions" (
	"alphabet_content_version_id" uuid PRIMARY KEY NOT NULL,
	"alphabet_unit_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"uppercase_form" char(1) NOT NULL,
	"lowercase_form" char(1) NOT NULL,
	"letter_name_audio_asset_id" uuid,
	"confusable_group_id" text,
	"content_status" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "alphabet_unit_versions_alphabet_unit_id_version_no_key" UNIQUE("alphabet_unit_id","version_no"),
	CONSTRAINT "alphabet_unit_versions_content_status_check" CHECK (content_status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text]))
);
--> statement-breakpoint
CREATE TABLE "alphabet_units" (
	"alphabet_unit_id" uuid PRIMARY KEY NOT NULL,
	"canonical_letter" char(1) NOT NULL,
	CONSTRAINT "alphabet_units_canonical_letter_key" UNIQUE("canonical_letter"),
	CONSTRAINT "alphabet_units_canonical_letter_check" CHECK (canonical_letter ~ '^[A-Z]$'::text)
);
--> statement-breakpoint
CREATE TABLE "answer_events" (
	"answer_event_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"config_version_id" uuid,
	"test_cycle_id" uuid,
	"practice_review_id" uuid,
	"source_kind" text NOT NULL,
	"question_token" uuid NOT NULL,
	"exercise_type" text NOT NULL,
	"evidence_channel" text,
	"template_id" text,
	"validator_version" integer,
	"raw_answer" jsonb,
	"normalized_answer" jsonb,
	"correctness" text NOT NULL,
	"timer_mode" text NOT NULL,
	"response_time_ms" integer,
	"scheduler_version" text,
	"parameter_set_version" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "answer_events_question_token_key" UNIQUE("question_token"),
	CONSTRAINT "answer_events_source_kind_check" CHECK (source_kind = ANY (ARRAY['test'::text, 'retest'::text, 'practice'::text, 'confirmation'::text, 'recovery_retest'::text])),
	CONSTRAINT "answer_events_correctness_check" CHECK (correctness = ANY (ARRAY['correct'::text, 'incorrect'::text, 'soft_error'::text, 'timeout'::text])),
	CONSTRAINT "answer_events_timer_mode_check" CHECK (timer_mode = ANY (ARRAY['adaptive'::text, 'extended_x2'::text, 'untimed'::text])),
	CONSTRAINT "answer_events_check" CHECK (((source_kind = ANY (ARRAY['test'::text, 'retest'::text, 'recovery_retest'::text])) AND (test_cycle_id IS NOT NULL) AND (practice_review_id IS NULL)) OR ((source_kind = ANY (ARRAY['practice'::text, 'confirmation'::text])) AND (practice_review_id IS NOT NULL) AND (test_cycle_id IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "assessment_answers" (
	"assessment_answer_id" uuid PRIMARY KEY NOT NULL,
	"assessment_session_id" uuid NOT NULL,
	"question_token" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"exercise_type" text NOT NULL,
	"raw_answer" jsonb,
	"normalized_answer" jsonb,
	"correct" boolean NOT NULL,
	"timeout" boolean DEFAULT false NOT NULL,
	"response_time_ms" integer,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "assessment_answers_question_token_key" UNIQUE("question_token")
);
--> statement-breakpoint
CREATE TABLE "assessment_sessions" (
	"assessment_session_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"state" text NOT NULL,
	"literacy_mode" text NOT NULL,
	"current_difficulty" smallint NOT NULL,
	"confirmed_difficulty" smallint DEFAULT 0 NOT NULL,
	"consecutive_correct" smallint DEFAULT 0 NOT NULL,
	"total_errors" smallint DEFAULT 0 NOT NULL,
	"shown_count" smallint DEFAULT 0 NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL,
	"snapshot" jsonb NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "assessment_sessions_state_check" CHECK (state = ANY (ARRAY['active'::text, 'completed'::text, 'aborted'::text, 'expired'::text]))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"audit_event_id" uuid PRIMARY KEY NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"reason_code" text,
	"request_id" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"before_json" jsonb,
	"after_json" jsonb,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"category_id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name_uk" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "categories_slug_key" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "class_category_selections" (
	"class_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "class_category_selections_pkey" PRIMARY KEY("class_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "class_daily_metrics" (
	"class_id" uuid NOT NULL,
	"learning_day" date NOT NULL,
	"metric_json" jsonb NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "class_daily_metrics_pkey" PRIMARY KEY("class_id","learning_day")
);
--> statement-breakpoint
CREATE TABLE "class_join_credentials" (
	"credential_id" uuid PRIMARY KEY NOT NULL,
	"class_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"token_fingerprint" text NOT NULL,
	"token_ciphertext" "bytea",
	"encryption_key_version" text,
	"status" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "class_join_credentials_token_hash_key" UNIQUE("token_hash"),
	CONSTRAINT "class_join_credentials_token_fingerprint_key" UNIQUE("token_fingerprint"),
	CONSTRAINT "class_join_credentials_status_check" CHECK (status = ANY (ARRAY['active'::text, 'revoked'::text])),
	CONSTRAINT "class_join_credentials_check" CHECK (((status = 'active'::text) AND (token_ciphertext IS NOT NULL) AND (encryption_key_version IS NOT NULL)) OR ((status = 'revoked'::text) AND (token_ciphertext IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "class_learning_settings" (
	"class_id" uuid PRIMARY KEY NOT NULL,
	"daily_target_new_items" smallint DEFAULT 10 NOT NULL,
	"maximum_stage" smallint DEFAULT 6 NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"updated_by" uuid NOT NULL,
	CONSTRAINT "class_learning_settings_daily_target_new_items_check" CHECK (((daily_target_new_items >= 10) AND (daily_target_new_items <= 30)) AND (((daily_target_new_items)::integer % 5) = 0)),
	CONSTRAINT "class_learning_settings_maximum_stage_check" CHECK ((maximum_stage >= 1) AND (maximum_stage <= 6))
);
--> statement-breakpoint
CREATE TABLE "class_memberships" (
	"membership_id" uuid PRIMARY KEY NOT NULL,
	"class_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"state" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "class_memberships_class_id_student_id_key" UNIQUE("class_id","student_id"),
	CONSTRAINT "class_memberships_state_check" CHECK (state = ANY (ARRAY['active'::text, 'left'::text, 'removed'::text, 'archived'::text]))
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"class_id" uuid PRIMARY KEY NOT NULL,
	"teacher_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"academic_year" text,
	"class_timezone" text NOT NULL,
	"enrollment_mode" text NOT NULL,
	"enrollment_open" boolean DEFAULT true NOT NULL,
	"status" text NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "classes_enrollment_mode_check" CHECK (enrollment_mode = ANY (ARRAY['automatic'::text, 'approval'::text])),
	CONSTRAINT "classes_status_check" CHECK (status = ANY (ARRAY['active'::text, 'archived'::text]))
);
--> statement-breakpoint
CREATE TABLE "config_versions" (
	"config_version_id" uuid PRIMARY KEY NOT NULL,
	"config_key" text NOT NULL,
	"version_no" integer NOT NULL,
	"value_json" jsonb NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "config_versions_config_key_version_no_key" UNIQUE("config_key","version_no")
);
--> statement-breakpoint
CREATE TABLE "consent_records" (
	"consent_record_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"policy_profile_version" text NOT NULL,
	"consent_scope" text NOT NULL,
	"status" text NOT NULL,
	"guardian_reference" text,
	"recorded_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "consent_records_status_check" CHECK (status = ANY (ARRAY['granted'::text, 'revoked'::text, 'expired'::text]))
);
--> statement-breakpoint
CREATE TABLE "content_assets" (
	"asset_id" uuid PRIMARY KEY NOT NULL,
	"asset_type" text NOT NULL,
	"storage_key" text NOT NULL,
	"access_mode" text NOT NULL,
	"locale" text,
	"source_url" text,
	"author_text" text,
	"license_type" text NOT NULL,
	"license_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"alt_text" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "content_assets_storage_key_key" UNIQUE("storage_key"),
	CONSTRAINT "content_assets_asset_type_check" CHECK (asset_type = ANY (ARRAY['image'::text, 'audio'::text, 'other'::text])),
	CONSTRAINT "content_assets_access_mode_check" CHECK (access_mode = ANY (ARRAY['public'::text, 'private'::text]))
);
--> statement-breakpoint
CREATE TABLE "context_accommodations" (
	"context_id" uuid PRIMARY KEY NOT NULL,
	"timer_mode" text DEFAULT 'adaptive' NOT NULL,
	"accessibility_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"set_by" uuid,
	"source" text NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "context_accommodations_timer_mode_check" CHECK (timer_mode = ANY (ARRAY['adaptive'::text, 'extended_x2'::text, 'untimed'::text])),
	CONSTRAINT "context_accommodations_source_check" CHECK (source = ANY (ARRAY['self'::text, 'teacher'::text, 'admin'::text]))
);
--> statement-breakpoint
CREATE TABLE "context_category_selections" (
	"context_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "context_category_selections_pkey" PRIMARY KEY("context_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "context_stage_pins" (
	"context_id" uuid NOT NULL,
	"stage" smallint NOT NULL,
	"stage_core_set_version_id" uuid NOT NULL,
	"pinned_at" timestamp with time zone NOT NULL,
	"pinned_by_event_id" uuid,
	CONSTRAINT "context_stage_pins_pkey" PRIMARY KEY("context_id","stage"),
	CONSTRAINT "context_stage_pins_stage_check" CHECK ((stage >= 1) AND (stage <= 5))
);
--> statement-breakpoint
CREATE TABLE "daily_learning_metrics" (
	"context_id" uuid NOT NULL,
	"learning_day" date NOT NULL,
	"metric_json" jsonb NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "daily_learning_metrics_pkey" PRIMARY KEY("context_id","learning_day")
);
--> statement-breakpoint
CREATE TABLE "domain_events" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"schema_version" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_user_id" uuid,
	"system_actor" text,
	"context_id" uuid,
	"session_id" uuid,
	"idempotency_key" text,
	"aggregate_type" text NOT NULL,
	"aggregate_id" uuid,
	"correlation_id" uuid,
	"causation_id" uuid,
	"content_version_id" uuid,
	"config_version_id" uuid,
	"state_version_before" bigint,
	"state_version_after" bigint,
	"payload" jsonb NOT NULL,
	CONSTRAINT "domain_events_actor_kind_check" CHECK (actor_kind = ANY (ARRAY['user'::text, 'system'::text])),
	CONSTRAINT "domain_events_check" CHECK (((actor_kind = 'user'::text) AND (actor_user_id IS NOT NULL) AND (system_actor IS NULL)) OR ((actor_kind = 'system'::text) AND (actor_user_id IS NULL) AND (system_actor IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "exposure_events" (
	"exposure_event_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"block_id" uuid,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"interaction_token" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text,
	"modality" text,
	"qualified" boolean NOT NULL,
	"rejection_reason" text,
	"event_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"server_occurred_at" timestamp with time zone NOT NULL,
	"client_occurred_at" timestamp with time zone,
	CONSTRAINT "exposure_events_interaction_token_key" UNIQUE("interaction_token")
);
--> statement-breakpoint
CREATE TABLE "idempotency_records" (
	"actor_subject" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"route_fingerprint" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_records_pkey" PRIMARY KEY("actor_subject","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"job_run_id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"error_code" text,
	"summary" jsonb
);
--> statement-breakpoint
CREATE TABLE "join_requests" (
	"join_request_id" uuid PRIMARY KEY NOT NULL,
	"class_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"credential_id" uuid,
	"state" text NOT NULL,
	"reason_code" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "join_requests_state_check" CHECK (state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "learning_block_items" (
	"block_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "learning_block_items_pkey" PRIMARY KEY("block_id","learning_item_id")
);
--> statement-breakpoint
CREATE TABLE "learning_blocks" (
	"block_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"block_type" text NOT NULL,
	"algorithm_version" text NOT NULL,
	"config_version_id" uuid,
	"selection_snapshot" jsonb NOT NULL,
	"presentation_seed" bigint,
	"state" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "learning_blocks_state_check" CHECK (state = ANY (ARRAY['active'::text, 'completed'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "learning_contexts" (
	"context_id" uuid PRIMARY KEY NOT NULL,
	"student_id" uuid NOT NULL,
	"context_type" text NOT NULL,
	"class_id" uuid,
	"status" text DEFAULT 'active' NOT NULL,
	"literacy_mode" text NOT NULL,
	"placement_difficulty" smallint DEFAULT 1 NOT NULL,
	"opened_stage" smallint DEFAULT 1 NOT NULL,
	"config_version_id" uuid,
	"privacy_policy_profile_version" text,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "uq_context_owner" UNIQUE("context_id","student_id"),
	CONSTRAINT "learning_contexts_context_type_check" CHECK (context_type = ANY (ARRAY['self'::text, 'class'::text])),
	CONSTRAINT "learning_contexts_status_check" CHECK (status = ANY (ARRAY['active'::text, 'archived'::text, 'consent_limited'::text])),
	CONSTRAINT "learning_contexts_literacy_mode_check" CHECK (literacy_mode = ANY (ARRAY['pre_reader'::text, 'emerging_reader'::text, 'independent_reader'::text])),
	CONSTRAINT "learning_contexts_placement_difficulty_check" CHECK ((placement_difficulty >= 1) AND (placement_difficulty <= 4)),
	CONSTRAINT "learning_contexts_opened_stage_check" CHECK ((opened_stage >= 1) AND (opened_stage <= 6)),
	CONSTRAINT "learning_contexts_check" CHECK (((context_type = 'self'::text) AND (class_id IS NULL)) OR ((context_type = 'class'::text) AND (class_id IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "learning_item_categories" (
	"content_version_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "learning_item_categories_pkey" PRIMARY KEY("content_version_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "learning_item_components" (
	"content_version_id" uuid NOT NULL,
	"component_learning_item_id" uuid NOT NULL,
	"slot_key" text NOT NULL,
	CONSTRAINT "learning_item_components_pkey" PRIMARY KEY("content_version_id","component_learning_item_id","slot_key")
);
--> statement-breakpoint
CREATE TABLE "learning_item_prerequisites" (
	"content_version_id" uuid NOT NULL,
	"prerequisite_learning_item_id" uuid NOT NULL,
	"requirement" text NOT NULL,
	CONSTRAINT "learning_item_prerequisites_pkey" PRIMARY KEY("content_version_id","prerequisite_learning_item_id"),
	CONSTRAINT "learning_item_prerequisites_requirement_check" CHECK (requirement = ANY (ARRAY['mandatory'::text, 'recommended'::text]))
);
--> statement-breakpoint
CREATE TABLE "learning_item_template_configs" (
	"content_version_id" uuid NOT NULL,
	"evidence_channel" text NOT NULL,
	"template_id" text NOT NULL,
	"validator_version" integer NOT NULL,
	"config_json" jsonb NOT NULL,
	CONSTRAINT "learning_item_template_configs_pkey" PRIMARY KEY("content_version_id","evidence_channel")
);
--> statement-breakpoint
CREATE TABLE "learning_item_version_assets" (
	"content_version_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "learning_item_version_assets_pkey" PRIMARY KEY("content_version_id","asset_id","role")
);
--> statement-breakpoint
CREATE TABLE "learning_item_versions" (
	"content_version_id" uuid PRIMARY KEY NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"content_status" text NOT NULL,
	"english_form" text NOT NULL,
	"ukrainian_meaning" text NOT NULL,
	"learning_stage_required" smallint NOT NULL,
	"cefr_level" text,
	"difficulty_level" smallint NOT NULL,
	"frequency_rank" integer,
	"usefulness_score" numeric,
	"semantic_group_id" uuid,
	"accepted_answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"accepted_spelling_variants" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pattern_structure" jsonb,
	"grammatical_frame" jsonb,
	"inflection_forms" jsonb,
	"grammar_features" jsonb,
	"register" text,
	"regional_variant" text,
	"variant_group_id" uuid,
	"assessment_eligible" boolean DEFAULT false NOT NULL,
	"source_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"last_substantive_editor_id" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"published_by" uuid,
	"publish_override_reason" text,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "learning_item_versions_learning_item_id_version_no_key" UNIQUE("learning_item_id","version_no"),
	CONSTRAINT "learning_item_versions_content_status_check" CHECK (content_status = ANY (ARRAY['draft'::text, 'in_review'::text, 'published'::text, 'deprecated'::text])),
	CONSTRAINT "learning_item_versions_learning_stage_required_check" CHECK ((learning_stage_required >= 1) AND (learning_stage_required <= 6)),
	CONSTRAINT "learning_item_versions_difficulty_level_check" CHECK ((difficulty_level >= 1) AND (difficulty_level <= 4))
);
--> statement-breakpoint
CREATE TABLE "learning_items" (
	"learning_item_id" uuid PRIMARY KEY NOT NULL,
	"sense_id" uuid,
	"item_type" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learning_sessions" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"context_id" uuid NOT NULL,
	"device_session_identifier" text,
	"started_at" timestamp with time zone NOT NULL,
	"last_activity_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"active_ms" bigint DEFAULT 0 NOT NULL,
	"passive_ms" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lexemes" (
	"lexeme_id" uuid PRIMARY KEY NOT NULL,
	"english_form" text NOT NULL,
	"normalized_form" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "memory_states" (
	"context_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"fsrs_state" jsonb NOT NULL,
	"difficulty" double precision,
	"stability" double precision,
	"retrievability" double precision,
	"due_at" timestamp with time zone NOT NULL,
	"last_review_at" timestamp with time zone,
	"scheduler_version" text NOT NULL,
	"parameter_set_version" text NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "memory_states_pkey" PRIMARY KEY("context_id","learning_item_id")
);
--> statement-breakpoint
CREATE TABLE "outbox_jobs" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"job_type" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text NOT NULL,
	"payload" jsonb NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"claim_token" uuid,
	"attempt" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 10 NOT NULL,
	"last_error_code" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "outbox_jobs_dedupe_key_key" UNIQUE("dedupe_key"),
	CONSTRAINT "outbox_jobs_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'claimed'::text, 'succeeded'::text, 'retry'::text, 'dead_letter'::text]))
);
--> statement-breakpoint
CREATE TABLE "points_ledger" (
	"points_event_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"class_id" uuid,
	"source_event_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"learning_day" date NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "points_ledger_source_event_id_key" UNIQUE("source_event_id")
);
--> statement-breakpoint
CREATE TABLE "practice_reviews" (
	"practice_review_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"config_version_id" uuid,
	"review_kind" text NOT NULL,
	"state" text NOT NULL,
	"activity_snapshot" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "practice_reviews_review_kind_check" CHECK (review_kind = ANY (ARRAY['due_review'::text, 'suspect_confirmation'::text, 'yellow_check'::text])),
	CONSTRAINT "practice_reviews_state_check" CHECK (state = ANY (ARRAY['active'::text, 'completed'::text, 'expired'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "privacy_deletion_requests" (
	"deletion_request_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"deletion_subject_hmac" text NOT NULL,
	"policy_profile_version" text NOT NULL,
	"status" text NOT NULL,
	"tombstone_object_ref" text,
	"requested_at" timestamp with time zone NOT NULL,
	"anonymized_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "privacy_deletion_requests_deletion_subject_hmac_key" UNIQUE("deletion_subject_hmac"),
	CONSTRAINT "privacy_deletion_requests_status_check" CHECK (status = ANY (ARRAY['requested'::text, 'anonymizing'::text, 'tombstone_written'::text, 'completed'::text, 'failed'::text]))
);
--> statement-breakpoint
CREATE TABLE "recovery_methods" (
	"recovery_method_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"method_type" text NOT NULL,
	"secret_hash" text,
	"verified_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "recovery_methods_method_type_check" CHECK (method_type = ANY (ARRAY['verified_email'::text, 'recovery_code'::text, 'admin_assisted'::text])),
	CONSTRAINT "recovery_methods_check" CHECK (((method_type = 'recovery_code'::text) AND (secret_hash IS NOT NULL)) OR (method_type <> 'recovery_code'::text))
);
--> statement-breakpoint
CREATE TABLE "semantic_groups" (
	"semantic_group_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"description" text,
	CONSTRAINT "semantic_groups_code_key" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "senses" (
	"sense_id" uuid PRIMARY KEY NOT NULL,
	"lexeme_id" uuid,
	"part_of_speech" text,
	"sense_key" text NOT NULL,
	"gloss_uk" text NOT NULL,
	CONSTRAINT "senses_sense_key_key" UNIQUE("sense_key")
);
--> statement-breakpoint
CREATE TABLE "staff_role_assignments" (
	"assignment_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"staff_role" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	"reason" text,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "staff_role_assignments_staff_role_check" CHECK (staff_role = ANY (ARRAY['content_editor'::text, 'content_reviewer'::text, 'content_publisher'::text, 'super_admin'::text])),
	CONSTRAINT "staff_role_assignments_status_check" CHECK (status = ANY (ARRAY['active'::text, 'revoked'::text]))
);
--> statement-breakpoint
CREATE TABLE "stage_core_set_items" (
	"core_set_version_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	CONSTRAINT "stage_core_set_items_pkey" PRIMARY KEY("core_set_version_id","learning_item_id")
);
--> statement-breakpoint
CREATE TABLE "stage_core_set_versions" (
	"core_set_version_id" uuid PRIMARY KEY NOT NULL,
	"stage" smallint NOT NULL,
	"version_no" integer NOT NULL,
	"status" text NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "stage_core_set_versions_stage_version_no_key" UNIQUE("stage","version_no"),
	CONSTRAINT "stage_core_set_versions_core_set_version_id_stage_key" UNIQUE("core_set_version_id","stage"),
	CONSTRAINT "stage_core_set_versions_stage_check" CHECK ((stage >= 1) AND (stage <= 5)),
	CONSTRAINT "stage_core_set_versions_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text]))
);
--> statement-breakpoint
CREATE TABLE "stage_metric_snapshots" (
	"context_id" uuid NOT NULL,
	"stage" smallint NOT NULL,
	"snapshot_at" timestamp with time zone NOT NULL,
	"metric_json" jsonb NOT NULL,
	CONSTRAINT "stage_metric_snapshots_pkey" PRIMARY KEY("context_id","stage","snapshot_at")
);
--> statement-breakpoint
CREATE TABLE "student_word_states" (
	"context_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"current_state" text NOT NULL,
	"mastery_scope" text DEFAULT 'written' NOT NULL,
	"passed_channels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"weak_channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exposure_count" integer DEFAULT 0 NOT NULL,
	"exposure_by_mode" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"correct_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"fall_count" integer DEFAULT 0 NOT NULL,
	"introduced_at" timestamp with time zone,
	"learned_at" timestamp with time zone,
	"last_seen" timestamp with time zone,
	"last_correct" timestamp with time zone,
	"last_error" timestamp with time zone,
	"queue_entered_at" timestamp with time zone,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "student_word_states_pkey" PRIMARY KEY("context_id","learning_item_id"),
	CONSTRAINT "student_word_states_current_state_check" CHECK (current_state = ANY (ARRAY['new'::text, 'learning'::text, 'ready_for_test'::text, 'green'::text, 'suspect'::text, 'yellow'::text, 'fallen'::text, 'relearning'::text, 'ready_for_retest'::text])),
	CONSTRAINT "student_word_states_mastery_scope_check" CHECK (mastery_scope = ANY (ARRAY['oral'::text, 'written'::text, 'oral_written'::text]))
);
--> statement-breakpoint
CREATE TABLE "teacher_applications" (
	"teacher_application_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"state" text NOT NULL,
	"policy_version" text NOT NULL,
	"evidence_metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"reason_code" text,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "teacher_applications_state_check" CHECK (state = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "test_channel_results" (
	"test_cycle_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"passed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "test_channel_results_pkey" PRIMARY KEY("test_cycle_id","channel"),
	CONSTRAINT "test_channel_results_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'pass'::text, 'fail'::text]))
);
--> statement-breakpoint
CREATE TABLE "test_cycles" (
	"test_cycle_id" uuid PRIMARY KEY NOT NULL,
	"context_id" uuid NOT NULL,
	"learning_item_id" uuid NOT NULL,
	"content_version_id" uuid NOT NULL,
	"config_version_id" uuid,
	"cycle_kind" text NOT NULL,
	"state" text NOT NULL,
	"required_channels" jsonb NOT NULL,
	"weak_channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"state_version" bigint DEFAULT 1 NOT NULL,
	CONSTRAINT "test_cycles_cycle_kind_check" CHECK (cycle_kind = ANY (ARRAY['first_test'::text, 'retest'::text, 'recovery_retest'::text])),
	CONSTRAINT "test_cycles_state_check" CHECK (state = ANY (ARRAY['active'::text, 'passed'::text, 'needs_relearn'::text, 'expired'::text, 'cancelled'::text]))
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"auth_subject" text NOT NULL,
	"username" text NOT NULL,
	"username_norm" text NOT NULL,
	"display_name" text,
	"birth_year" smallint,
	"role" text NOT NULL,
	"account_status" text DEFAULT 'active' NOT NULL,
	"teacher_status" text,
	"profile_timezone" text NOT NULL,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"last_active_context_id" uuid,
	"state_version" bigint DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"anonymized_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "user_profiles_auth_subject_key" UNIQUE("auth_subject"),
	CONSTRAINT "user_profiles_username_norm_key" UNIQUE("username_norm"),
	CONSTRAINT "user_profiles_birth_year_check" CHECK ((birth_year >= 1900) AND (birth_year <= 2100)),
	CONSTRAINT "user_profiles_role_check" CHECK (role = ANY (ARRAY['student'::text, 'teacher'::text, 'admin'::text])),
	CONSTRAINT "user_profiles_account_status_check" CHECK (account_status = ANY (ARRAY['active'::text, 'suspended'::text])),
	CONSTRAINT "user_profiles_teacher_status_check" CHECK (teacher_status = ANY (ARRAY['pending'::text, 'active'::text, 'rejected'::text, 'suspended'::text])),
	CONSTRAINT "user_profiles_check" CHECK (((role = 'teacher'::text) AND (teacher_status IS NOT NULL)) OR ((role <> 'teacher'::text) AND (teacher_status IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "validator_definitions" (
	"template_id" text NOT NULL,
	"validator_version" integer NOT NULL,
	"stage" smallint NOT NULL,
	"evidence_channel" text NOT NULL,
	"status" text NOT NULL,
	"schema_json" jsonb NOT NULL,
	"normalization_profile" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "validator_definitions_pkey" PRIMARY KEY("template_id","validator_version"),
	CONSTRAINT "validator_definitions_stage_check" CHECK ((stage >= 3) AND (stage <= 6)),
	CONSTRAINT "validator_definitions_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'published'::text, 'deprecated'::text]))
);
--> statement-breakpoint
CREATE TABLE "weekly_ranking_snapshots" (
	"class_id" uuid NOT NULL,
	"week_start" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"ranking_json" jsonb NOT NULL,
	CONSTRAINT "weekly_ranking_snapshots_pkey" PRIMARY KEY("class_id","week_start")
);
--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "alphabet_answer_events_alphabet_session_id_fkey" FOREIGN KEY ("alphabet_session_id") REFERENCES "public"."alphabet_sessions"("alphabet_session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "alphabet_answer_events_alphabet_check_cycle_id_fkey" FOREIGN KEY ("alphabet_check_cycle_id") REFERENCES "public"."alphabet_check_cycles"("alphabet_check_cycle_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "alphabet_answer_events_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "alphabet_answer_events_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "alphabet_answer_events_alphabet_content_version_id_fkey" FOREIGN KEY ("alphabet_content_version_id") REFERENCES "public"."alphabet_unit_versions"("alphabet_content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_answer_events" ADD CONSTRAINT "fk_alphabet_answer_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_channel_results" ADD CONSTRAINT "alphabet_channel_results_alphabet_check_cycle_id_fkey" FOREIGN KEY ("alphabet_check_cycle_id") REFERENCES "public"."alphabet_check_cycles"("alphabet_check_cycle_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_check_cycles" ADD CONSTRAINT "alphabet_check_cycles_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_check_cycles" ADD CONSTRAINT "alphabet_check_cycles_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_check_cycles" ADD CONSTRAINT "alphabet_check_cycles_alphabet_content_version_id_fkey" FOREIGN KEY ("alphabet_content_version_id") REFERENCES "public"."alphabet_unit_versions"("alphabet_content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_check_cycles" ADD CONSTRAINT "fk_alphabet_cycle_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_letter_states" ADD CONSTRAINT "alphabet_letter_states_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_letter_states" ADD CONSTRAINT "alphabet_letter_states_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_memory_states" ADD CONSTRAINT "alphabet_memory_states_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_memory_states" ADD CONSTRAINT "alphabet_memory_states_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_sequence_items" ADD CONSTRAINT "alphabet_sequence_items_alphabet_sequence_version_id_fkey" FOREIGN KEY ("alphabet_sequence_version_id") REFERENCES "public"."alphabet_sequence_versions"("alphabet_sequence_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_sequence_items" ADD CONSTRAINT "alphabet_sequence_items_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_sessions" ADD CONSTRAINT "alphabet_sessions_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_unit_versions" ADD CONSTRAINT "alphabet_unit_versions_alphabet_unit_id_fkey" FOREIGN KEY ("alphabet_unit_id") REFERENCES "public"."alphabet_units"("alphabet_unit_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alphabet_unit_versions" ADD CONSTRAINT "alphabet_unit_versions_letter_name_audio_asset_id_fkey" FOREIGN KEY ("letter_name_audio_asset_id") REFERENCES "public"."content_assets"("asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "answer_events_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "answer_events_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "answer_events_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "answer_events_test_cycle_id_fkey" FOREIGN KEY ("test_cycle_id") REFERENCES "public"."test_cycles"("test_cycle_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "answer_events_practice_review_id_fkey" FOREIGN KEY ("practice_review_id") REFERENCES "public"."practice_reviews"("practice_review_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_events" ADD CONSTRAINT "fk_answer_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_assessment_session_id_fkey" FOREIGN KEY ("assessment_session_id") REFERENCES "public"."assessment_sessions"("assessment_session_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_answers" ADD CONSTRAINT "assessment_answers_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_sessions" ADD CONSTRAINT "assessment_sessions_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_category_selections" ADD CONSTRAINT "class_category_selections_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_category_selections" ADD CONSTRAINT "class_category_selections_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("category_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_daily_metrics" ADD CONSTRAINT "class_daily_metrics_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_join_credentials" ADD CONSTRAINT "class_join_credentials_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_join_credentials" ADD CONSTRAINT "class_join_credentials_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_join_credentials" ADD CONSTRAINT "class_join_credentials_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_learning_settings" ADD CONSTRAINT "class_learning_settings_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_learning_settings" ADD CONSTRAINT "class_learning_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_memberships" ADD CONSTRAINT "class_memberships_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_memberships" ADD CONSTRAINT "class_memberships_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_accommodations" ADD CONSTRAINT "context_accommodations_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_accommodations" ADD CONSTRAINT "context_accommodations_set_by_fkey" FOREIGN KEY ("set_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_category_selections" ADD CONSTRAINT "context_category_selections_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_category_selections" ADD CONSTRAINT "context_category_selections_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("category_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_stage_pins" ADD CONSTRAINT "context_stage_pins_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "context_stage_pins" ADD CONSTRAINT "context_stage_pins_stage_core_set_version_id_stage_fkey" FOREIGN KEY ("stage_core_set_version_id","stage") REFERENCES "public"."stage_core_set_versions"("core_set_version_id","stage") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_learning_metrics" ADD CONSTRAINT "daily_learning_metrics_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."learning_sessions"("session_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_config_version_id_fkey" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exposure_events" ADD CONSTRAINT "exposure_events_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exposure_events" ADD CONSTRAINT "exposure_events_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "public"."learning_blocks"("block_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exposure_events" ADD CONSTRAINT "exposure_events_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exposure_events" ADD CONSTRAINT "exposure_events_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."outbox_jobs"("job_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "public"."class_join_credentials"("credential_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_requests" ADD CONSTRAINT "join_requests_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_block_items" ADD CONSTRAINT "learning_block_items_block_id_fkey" FOREIGN KEY ("block_id") REFERENCES "public"."learning_blocks"("block_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_block_items" ADD CONSTRAINT "learning_block_items_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_block_items" ADD CONSTRAINT "learning_block_items_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_blocks" ADD CONSTRAINT "learning_blocks_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_blocks" ADD CONSTRAINT "fk_block_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_contexts" ADD CONSTRAINT "learning_contexts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_contexts" ADD CONSTRAINT "learning_contexts_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_contexts" ADD CONSTRAINT "fk_context_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_categories" ADD CONSTRAINT "learning_item_categories_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_categories" ADD CONSTRAINT "learning_item_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("category_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_components" ADD CONSTRAINT "learning_item_components_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_components" ADD CONSTRAINT "learning_item_components_component_learning_item_id_fkey" FOREIGN KEY ("component_learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_prerequisites" ADD CONSTRAINT "learning_item_prerequisites_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_prerequisites" ADD CONSTRAINT "learning_item_prerequisites_prerequisite_learning_item_id_fkey" FOREIGN KEY ("prerequisite_learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_template_configs" ADD CONSTRAINT "learning_item_template_configs_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_template_configs" ADD CONSTRAINT "learning_item_template_config_template_id_validator_versio_fkey" FOREIGN KEY ("template_id","validator_version") REFERENCES "public"."validator_definitions"("template_id","validator_version") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_version_assets" ADD CONSTRAINT "learning_item_version_assets_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "public"."content_assets"("asset_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_version_assets" ADD CONSTRAINT "learning_item_version_assets_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_semantic_group_id_fkey" FOREIGN KEY ("semantic_group_id") REFERENCES "public"."semantic_groups"("semantic_group_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_last_substantive_editor_id_fkey" FOREIGN KEY ("last_substantive_editor_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_item_versions" ADD CONSTRAINT "learning_item_versions_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_items" ADD CONSTRAINT "learning_items_sense_id_fkey" FOREIGN KEY ("sense_id") REFERENCES "public"."senses"("sense_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_sessions" ADD CONSTRAINT "learning_sessions_context_id_user_id_fkey" FOREIGN KEY ("context_id","user_id") REFERENCES "public"."learning_contexts"("context_id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_states" ADD CONSTRAINT "memory_states_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_states" ADD CONSTRAINT "memory_states_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_ledger" ADD CONSTRAINT "points_ledger_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_reviews" ADD CONSTRAINT "practice_reviews_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_reviews" ADD CONSTRAINT "practice_reviews_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_reviews" ADD CONSTRAINT "practice_reviews_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_reviews" ADD CONSTRAINT "fk_practice_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_deletion_requests" ADD CONSTRAINT "privacy_deletion_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_methods" ADD CONSTRAINT "recovery_methods_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "senses" ADD CONSTRAINT "senses_lexeme_id_fkey" FOREIGN KEY ("lexeme_id") REFERENCES "public"."lexemes"("lexeme_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_role_assignments" ADD CONSTRAINT "staff_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_role_assignments" ADD CONSTRAINT "staff_role_assignments_granted_by_fkey" FOREIGN KEY ("granted_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_role_assignments" ADD CONSTRAINT "staff_role_assignments_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_core_set_items" ADD CONSTRAINT "stage_core_set_items_core_set_version_id_fkey" FOREIGN KEY ("core_set_version_id") REFERENCES "public"."stage_core_set_versions"("core_set_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_core_set_items" ADD CONSTRAINT "stage_core_set_items_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_metric_snapshots" ADD CONSTRAINT "stage_metric_snapshots_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_word_states" ADD CONSTRAINT "student_word_states_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_word_states" ADD CONSTRAINT "student_word_states_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_applications" ADD CONSTRAINT "teacher_applications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_applications" ADD CONSTRAINT "teacher_applications_decided_by_fkey" FOREIGN KEY ("decided_by") REFERENCES "public"."user_profiles"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_channel_results" ADD CONSTRAINT "test_channel_results_test_cycle_id_fkey" FOREIGN KEY ("test_cycle_id") REFERENCES "public"."test_cycles"("test_cycle_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cycles" ADD CONSTRAINT "test_cycles_context_id_fkey" FOREIGN KEY ("context_id") REFERENCES "public"."learning_contexts"("context_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cycles" ADD CONSTRAINT "test_cycles_learning_item_id_fkey" FOREIGN KEY ("learning_item_id") REFERENCES "public"."learning_items"("learning_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cycles" ADD CONSTRAINT "test_cycles_content_version_id_fkey" FOREIGN KEY ("content_version_id") REFERENCES "public"."learning_item_versions"("content_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cycles" ADD CONSTRAINT "fk_test_cycle_config_version" FOREIGN KEY ("config_version_id") REFERENCES "public"."config_versions"("config_version_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "fk_user_last_context_owner" FOREIGN KEY ("last_active_context_id","user_id") REFERENCES "public"."learning_contexts"("context_id","student_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_ranking_snapshots" ADD CONSTRAINT "weekly_ranking_snapshots_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "public"."classes"("class_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_alphabet_active_check" ON "alphabet_check_cycles" USING btree ("context_id","alphabet_unit_id") WHERE (state = 'active'::text);--> statement-breakpoint
CREATE INDEX "ix_alphabet_due" ON "alphabet_memory_states" USING btree ("context_id","due_at");--> statement-breakpoint
CREATE INDEX "ix_answers_context_time" ON "answer_events" USING btree ("context_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_context_active_assessment" ON "assessment_sessions" USING btree ("context_id") WHERE (state = 'active'::text);--> statement-breakpoint
CREATE INDEX "ix_audit_target_time" ON "audit_events" USING btree ("target_type","target_id","occurred_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_class_active_join_credential" ON "class_join_credentials" USING btree ("class_id") WHERE (status = 'active'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_student_active_real_class" ON "class_memberships" USING btree ("student_id") WHERE (state = 'active'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_effective_consent_grant" ON "consent_records" USING btree ("user_id","policy_profile_version","consent_scope") WHERE (status = 'granted'::text);--> statement-breakpoint
CREATE INDEX "ix_domain_events_aggregate" ON "domain_events" USING btree ("aggregate_type","aggregate_id","occurred_at");--> statement-breakpoint
CREATE INDEX "ix_exposure_context_item_time" ON "exposure_events" USING btree ("context_id","learning_item_id","server_occurred_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "ix_idempotency_expiry" ON "idempotency_records" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_student_pending_join_request" ON "join_requests" USING btree ("student_id") WHERE (state = 'pending'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_student_class_context" ON "learning_contexts" USING btree ("student_id","class_id") WHERE (context_type = 'class'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_student_self_context" ON "learning_contexts" USING btree ("student_id") WHERE (context_type = 'self'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_learning_item_one_published" ON "learning_item_versions" USING btree ("learning_item_id") WHERE (content_status = 'published'::text);--> statement-breakpoint
CREATE INDEX "ix_learning_sessions_context_time" ON "learning_sessions" USING btree ("context_id","started_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "ix_memory_due" ON "memory_states" USING btree ("context_id","due_at");--> statement-breakpoint
CREATE INDEX "ix_outbox_due" ON "outbox_jobs" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_context_active_practice_review" ON "practice_reviews" USING btree ("context_id") WHERE (state = 'active'::text);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_active_recovery_code" ON "recovery_methods" USING btree ("user_id") WHERE ((method_type = 'recovery_code'::text) AND (used_at IS NULL) AND (revoked_at IS NULL));--> statement-breakpoint
CREATE UNIQUE INDEX "uq_active_staff_role" ON "staff_role_assignments" USING btree ("user_id","staff_role") WHERE (status = 'active'::text);--> statement-breakpoint
CREATE INDEX "ix_word_state_context_state" ON "student_word_states" USING btree ("context_id","current_state");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_teacher_application_pending" ON "teacher_applications" USING btree ("user_id") WHERE (state = 'pending'::text);--> statement-breakpoint
CREATE INDEX "ix_test_cycles_context_state" ON "test_cycles" USING btree ("context_id","state","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_active_test_cycle" ON "test_cycles" USING btree ("context_id","learning_item_id") WHERE (state = 'active'::text);