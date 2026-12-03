import { z } from 'zod';
import { ErrorResponse, ExpectedVersion, MutationMeta } from './common.ts';
import { ERRORS } from './errors.ts';
import { operationMeta } from './operation-meta.ts';
import { ALL_OPERATIONS } from './operations.ts';

type Json = Record<string, unknown>;

/**
 * Поля спільних схем, перелічені в Arch v1.4 F.2 без типів. Типи ще не визначені нормативно,
 * тому в OpenAPI вони позначені `x-schema-status: pending` разом зі списком обов'язкових полів.
 */
const F2_FIELD_LISTS: Record<string, string[]> = {
  NextActivitySnapshot: ['activity_type', 'context_id', 'snapshot_id', 'state_version', 'payload'],
  FormalQuestion: ['question_token', 'exercise_type', 'evidence_channel', 'timer_mode'],
  StaffRoleAssignment: [
    'assignment_id',
    'user_id',
    'staff_role',
    'status',
    'granted_by',
    'granted_at',
    'state_version',
  ],
  ClassLearningSettings: [
    'class_id',
    'daily_target_new_items',
    'maximum_stage',
    'category_ids',
    'state_version',
    'effective_at',
  ],
  ContextAccommodation: ['context_id', 'timer_mode', 'state_version', 'updated_at'],
  PracticeReview: [
    'practice_review_id',
    'context_id',
    'review_kind',
    'state',
    'expires_at',
    'state_version',
  ],
  AlphabetCheckCycle: [
    'alphabet_check_cycle_id',
    'context_id',
    'required_channels',
    'weak_channels',
    'state',
    'expires_at',
    'state_version',
  ],
};

function fromZod(schema: z.ZodType): Json {
  const json = { ...(z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Json) };
  delete json.$schema;
  return json;
}

/** `Page<ClassMember>` → {page:true, name:'ClassMember'}; `ContextSummary[]` → array; інше — перший ідентифікатор. */
export function parseResponseSchema(text: string): {
  name: string;
  wrapper: 'none' | 'array' | 'page';
} {
  const page = /^Page<(\w+)>/.exec(text);
  if (page) return { name: page[1], wrapper: 'page' };
  const id = /^(\w+)(\[\])?/.exec(text);
  if (!id) throw new Error(`Unparseable response schema: ${text}`);
  return { name: id[1], wrapper: id[2] ? 'array' : 'none' };
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

export function buildOpenApi(): Json {
  const schemas: Record<string, Json> = {
    ErrorResponse: fromZod(ErrorResponse),
    MutationMeta: fromZod(MutationMeta),
    ExpectedVersion: fromZod(ExpectedVersion),
  };
  const paths: Record<string, Record<string, Json>> = {};

  for (const op of ALL_OPERATIONS) {
    const meta = operationMeta(op);
    const resp = parseResponseSchema(meta.responseSchema);
    schemas[resp.name] ??= {
      type: 'object',
      'x-schema-status': 'pending',
      ...(F2_FIELD_LISTS[resp.name] ? { required: F2_FIELD_LISTS[resp.name] } : {}),
      description: `Arch v1.4 F.1/F.2: ${resp.name}. Поля ще не специфіковані нормативно.`,
    };
    const body =
      resp.wrapper === 'page'
        ? {
            type: 'object',
            required: ['items'],
            properties: {
              items: { type: 'array', items: ref(resp.name) },
              next_cursor: { type: 'string' },
            },
          }
        : resp.wrapper === 'array'
          ? { type: 'array', items: ref(resp.name) }
          : ref(resp.name);

    const parameters: Json[] = meta.pathParams.map((p) => ({
      name: p,
      in: 'path',
      required: true,
      schema: { type: 'string', format: 'uuid' },
    }));
    if (meta.requiresIdempotencyKey) {
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { type: 'string', minLength: 8, maxLength: 200 },
      });
    }
    if (meta.cursorPaginated)
      parameters.push({ name: 'cursor', in: 'query', required: false, schema: { type: 'string' } });

    const required = [
      ...(meta.requiresExpectedStateVersion ? ['expected_state_version'] : []),
      ...(meta.requiresQuestionToken ? ['question_token'] : []),
      ...(meta.requiresInteractionToken ? ['interaction_token'] : []),
    ];
    const properties: Json = {
      ...(meta.requiresExpectedStateVersion
        ? { expected_state_version: { type: 'integer', minimum: 1 } }
        : {}),
      ...(meta.acceptsExpectedVersions
        ? {
            expected_versions: {
              type: 'object',
              additionalProperties: { type: 'integer', minimum: 1 },
            },
          }
        : {}),
      ...(meta.requiresQuestionToken ? { question_token: { type: 'string', format: 'uuid' } } : {}),
      ...(meta.requiresInteractionToken
        ? { interaction_token: { type: 'string', format: 'uuid' } }
        : {}),
    };

    const responses: Json = {};
    for (const s of meta.successStatuses) {
      responses[String(s)] = {
        description: op.success,
        content: { 'application/json': { schema: body } },
      };
    }
    responses.default = {
      description: 'Error (ТЗ v1.2 §20.18 / Arch v1.4 F.3)',
      content: { 'application/json': { schema: ref('ErrorResponse') } },
    };

    (paths[op.path] ??= {})[op.method.toLowerCase()] = {
      operationId: op.operationId,
      tags: [op.area],
      'x-auth': op.auth,
      'x-write-contract': op.writeContract,
      ...(parameters.length ? { parameters } : {}),
      ...(op.method !== 'GET'
        ? {
            requestBody: {
              required: required.length > 0,
              content: {
                'application/json': {
                  schema: { type: 'object', 'x-schema-status': 'pending', required, properties },
                },
              },
            },
          }
        : {}),
      responses,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'English Words API',
      version: '1.0.0-catalog',
      description:
        'Згенеровано з packages/contracts (Arch v1.4 App F, ТЗ v1.2 §20.17–20.18, §20.23). Не редагувати вручну. ' +
        'x-schema-status: pending — поля ще не специфіковані нормативно.',
    },
    servers: [{ url: '/api/v1' }],
    paths: Object.fromEntries(
      Object.entries(paths).map(([p, v]) => [p.replace(/^\/api\/v1/, ''), v]),
    ),
    components: {
      schemas: Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))),
    },
    'x-error-catalog': ERRORS,
  };
}
