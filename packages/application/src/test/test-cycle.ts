/**
 * TEST → GREEN → листок — Arch v1.4 F.1 (startTestCycle / answerTestQuestion), ТЗ v1.2 §9.4–9.10, §20.4, §20.11; ADR-0011.
 *
 * Один TestCycle = один LearningItem; клієнт чергує питання кількох циклів (A всіх слів → B → C, §9.4).
 * D-41 / ADR-0015 (власник 26.11): перший цикл має ОДИН канал (випадковий із доступних) — одне питання на слово в
 * перевірці на 20 слів; провал → LEARNING: блок повторення з іншою грою, потім знову перевірка.
 * Питання детерміновані: question_token = UUIDv8(SHA-256("test:<cycle>:<channel>:<attempt>")), варіанти — від token,
 * тому окремої таблиці виданих питань не треба (App E її не має, N-39). Correctness рахує лише сервер.
 * Повний TEST без early-fail; коли записано всі канали: усі PASS → GREEN + MemoryState (consolidation наступного
 * learning day) + листок; інакше needs_relearn → LEARNING з weak_channels. RETEST — той самий цикл, поки PASS дійсні
 * 24 год (§20.11, N-11), перевіряє лише слабкі канали.
 */
import {
  AnswerTestRequest,
  type FormalQuestion,
  StartTestCycleRequest,
  type TestChannel,
  type TestCycle as TestCycleView,
  type TestStepResult,
} from '@ew/contracts/test';
import type { IdempotencyWrite } from '@ew/db/commands/assessment';
import { readIdempotency } from '@ew/db/commands/practice-answer';
import {
  type CycleRow,
  commitAnswer,
  expireCycle,
  readLatestCycle,
  readOwnedCycle,
  readRecentAnswers,
  readTestContext,
  readTestItems,
  readWordState,
  startCycle,
  type TestContextRow,
  type TestItemRow,
} from '@ew/db/commands/test-cycle';
import { pgError, type SqlClient } from '@ew/db/sql';
import {
  DEFAULT_CHANNEL_PASS_TTL_HOURS,
  FSRS6_BASELINE,
  TEST_CHANNELS,
  TEST_QUESTIONS_V1,
  TEST_TIMER_V1,
  checkChannels,
  type TestCycle as DomainCycle,
  type TestItem,
  chooseDistractors,
  evaluateTestAnswer,
  exerciseFor,
  exerciseForQuestion,
  initMemoryState,
  inputKindOf,
  letterTiles,
  misspellingOptionId,
  misspellings,
  optionOrder,
  recordChannelResult,
  timeLimitMs,
  weakChannelsOf,
} from '@ew/domain';
import { IDEMPOTENCY_RETENTION_DAYS, requestHash } from '../idempotency';
import { isEnglishWord } from '../learning/lexicon';

export const START_TEST_ROUTE = 'POST /api/v1/contexts/{id}/test-cycles';
export const ANSWER_TEST_ROUTE = 'POST /api/v1/test-cycles/{id}/answers';
/** Версія валідатора відповідей (answer_events.validator_version). */
export const TEST_VALIDATOR_VERSION = 1;

export interface TestDeps {
  readonly sql: SqlClient;
  readonly now: () => number;
  readonly newId: () => string;
}

type Fail<C extends string> = { ok: false; code: C; details?: Record<string, unknown> };

const ms = (v: string | Date) => new Date(v).getTime();
const iso = (v: string | Date) => new Date(v).toISOString();
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const idemExpiry = (nowMs: number) =>
  new Date(nowMs + IDEMPOTENCY_RETENTION_DAYS * 24 * 3600 * 1000).toISOString();
const json = <T>(v: unknown): T => (typeof v === 'string' ? JSON.parse(v) : v) as T;

/** UUIDv8 з SHA-256 (RFC 9562), як interaction_token карток (N-30). */
export async function questionToken(
  cycleId: string,
  channel: string,
  attempt: number,
): Promise<string> {
  const bytes = new TextEncoder().encode(`test:${cycleId}:${channel}:${attempt}`);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16);
  d[6] = (d[6]! & 0x0f) | 0x80;
  d[8] = (d[8]! & 0x3f) | 0x80;
  const h = [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

interface Answer {
  lang?: string;
  value?: string;
}
export function toItem(r: TestItemRow): TestItem & { contentVersionId: string } {
  const acc = json<Answer[] | null>(r.accepted_answers) ?? [];
  const spell = json<(Answer | string)[] | null>(r.accepted_spelling_variants) ?? [];
  const media = json<{
    image_url?: string | null;
    audio_en_url?: string | null;
    audio_uk_url?: string | null;
  } | null>(r.media);
  return {
    learningItemId: r.learning_item_id,
    contentVersionId: r.content_version_id,
    english: r.english_form,
    ukrainian: r.ukrainian_meaning,
    difficultyLevel: Number(r.difficulty_level),
    semanticGroup: r.semantic_group,
    imageUrl: media?.image_url ?? null,
    audioEnUrl: media?.audio_en_url ?? null,
    audioUkUrl: media?.audio_uk_url ?? null,
    acceptedEn: [
      ...acc.filter((a) => a.lang === 'en' && a.value).map((a) => a.value!),
      ...spell.map((s) => (typeof s === 'string' ? s : (s.value ?? ''))).filter(Boolean),
    ],
    acceptedUk: acc.filter((a) => a.lang === 'uk' && a.value).map((a) => a.value!),
  };
}

const ageOf = (ctx: TestContextRow) =>
  ctx.birth_year == null ? null : Number(ctx.current_year) - Number(ctx.birth_year);

export async function limitFor(
  deps: TestDeps,
  ctx: TestContextRow,
  exercise: ReturnType<typeof exerciseFor>,
  level: number,
) {
  const recent = await readRecentAnswers(deps.sql, ctx.context_id, exercise!);
  return timeLimitMs({
    exercise: exercise!,
    // Налаштувань accommodation у схемі ще немає → adaptive для всіх (N-39).
    mode: 'adaptive',
    age: ageOf(ctx),
    difficultyLevel: level,
    recent: recent.map((r) => ({
      correct: r.correctness === 'correct',
      responseTimeMs: r.response_time_ms,
      timeLimitMs: r.time_limit_ms,
    })),
  });
}

async function buildQuestion(
  deps: TestDeps,
  ctx: TestContextRow,
  cycleId: string,
  channel: TestChannel,
  attempt: number,
  target: TestItem,
  pool: readonly TestItem[],
): Promise<FormalQuestion> {
  const token = await questionToken(cycleId, channel, attempt);
  return {
    ...(await questionFor(deps, ctx, token, channel, target, pool)),
    test_cycle_id: cycleId,
  };
}

/**
 * Формальне питання каналу (F.2 FormalQuestion без прив'язки до циклу): вправа за literacy mode, варіанти від token,
 * адаптивний ліміт (§9.10). Спільне для TEST і PRACTICE (ADR-0011, ADR-0012).
 */
export async function questionFor(
  deps: TestDeps,
  ctx: TestContextRow,
  token: string,
  channel: TestChannel,
  target: TestItem,
  pool: readonly TestItem[],
  opts: { allowTyping?: boolean } = {},
): Promise<Omit<FormalQuestion, 'test_cycle_id'>> {
  // D-39: формат чергується від token; на відповідь той самий token дає ту саму вправу.
  const exercise = exerciseForQuestion(channel, ctx.literacy_mode, target, token, {
    isWord: isEnglishWord,
    allowTyping: opts.allowTyping ?? false,
  })!;
  const kind = inputKindOf(exercise);
  const options =
    kind !== 'choice'
      ? null
      : exercise === 'SPELLING'
        ? // D-39 «Правильне написання»: правильна форма (id = item) + 3 форми з помилками (синтетичні id).
          optionOrder(
            target,
            misspellings(target.english, token, isEnglishWord).map((m) => ({
              ...target,
              learningItemId: misspellingOptionId(token, m),
              english: m,
            })),
            token,
          ).map((o) => ({
            option_id: o.learningItemId,
            text: o.english,
            image_url: null,
            audio_url: null,
          }))
        : optionOrder(target, chooseDistractors(target, pool, exercise, token), token).map((o) => ({
            option_id: o.learningItemId,
            text:
              exercise === 'EX-02' || exercise === 'AUDIO-UA'
                ? o.ukrainian
                : exercise === 'EX-01' || exercise === 'EX-03'
                  ? o.english
                  : null,
            image_url: exercise === 'AUDIO-IMAGE' ? o.imageUrl : null,
            audio_url:
              exercise === 'UA-AUDIO-EN-AUDIO' || exercise === 'IMAGE-EN-AUDIO'
                ? o.audioEnUrl
                : null,
          }));
  const p = {
    'EX-01': { text: target.ukrainian, lang: 'uk', image: null, audio: target.audioUkUrl },
    'EX-02': { text: target.english, lang: 'en', image: null, audio: target.audioEnUrl },
    'EX-03': { text: null, lang: null, image: target.imageUrl, audio: null },
    'EX-06': { text: target.ukrainian, lang: 'uk', image: null, audio: target.audioUkUrl },
    'AUDIO-UA': { text: null, lang: 'en', image: null, audio: target.audioEnUrl },
    'AUDIO-IMAGE': { text: null, lang: 'en', image: null, audio: target.audioEnUrl },
    'UA-AUDIO-EN-AUDIO': { text: null, lang: 'uk', image: null, audio: target.audioUkUrl },
    'IMAGE-EN-AUDIO': { text: null, lang: null, image: target.imageUrl, audio: null },
    // Без картинки й англійського аудіо: вони підказали б написання (D-39).
    LETTERS: { text: target.ukrainian, lang: 'uk', image: null, audio: target.audioUkUrl },
    SPELLING: { text: target.ukrainian, lang: 'uk', image: null, audio: target.audioUkUrl },
  }[exercise] as {
    text: string | null;
    lang: 'en' | 'uk' | null;
    image: string | null;
    audio: string | null;
  };
  return {
    question_token: token,
    evidence_channel: channel,
    exercise_type: exercise,
    input: kind,
    timer_mode: exercise === 'LETTERS' ? 'untimed' : 'adaptive',
    time_limit_ms: await limitFor(deps, ctx, exercise, target.difficultyLevel),
    prompt_text: p.text,
    prompt_lang: p.lang,
    prompt_image_url: p.image,
    prompt_audio_url: p.audio,
    options,
    letters: exercise === 'LETTERS' ? letterTiles(target.english, token) : null,
  };
}

const pendingOf = (c: Pick<CycleRow, 'required_channels' | 'channels'>) => {
  const st = json<Record<string, string>>(c.channels);
  return json<TestChannel[]>(c.required_channels).filter((ch) => st[ch] === 'pending');
};

async function cycleView(
  deps: TestDeps,
  ctx: TestContextRow,
  c: {
    id: string;
    itemId: string;
    kind: TestCycleView['cycle_kind'];
    state: TestCycleView['state'];
    version: number;
    expiresAt: string;
    required: TestChannel[];
    pending: TestChannel[];
    attempts: Record<string, number>;
  },
  target: TestItem,
  pool: readonly TestItem[],
): Promise<TestCycleView> {
  const questions: FormalQuestion[] = [];
  for (const ch of TEST_CHANNELS)
    if (c.pending.includes(ch))
      questions.push(
        await buildQuestion(deps, ctx, c.id, ch, (c.attempts[ch] ?? 0) + 1, target, pool),
      );
  return {
    test_cycle_id: c.id,
    context_id: ctx.context_id,
    learning_item_id: c.itemId,
    cycle_kind: c.kind,
    state: c.state,
    state_version: c.version,
    expires_at: c.expiresAt,
    required_channels: c.required,
    questions,
  };
}

async function replayOf<T>(
  deps: TestDeps,
  subject: string,
  key: string,
  route: string,
  hash: string,
  now: string,
): Promise<
  | { ok: true; body: T; status: number }
  | Fail<'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'>
  | null
> {
  const rec = await readIdempotency(deps.sql, subject, key, now);
  if (!rec) return null;
  if (rec.route_fingerprint !== route || rec.request_hash !== hash)
    return { ok: false, code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' };
  return { ok: true, body: rec.response_body as T, status: Number(rec.response_status) };
}

const validation = (issues: readonly { path: readonly PropertyKey[] }[]) => ({
  ok: false as const,
  code: 'VALIDATION_ERROR' as const,
  details: { fields: issues.map((i) => i.path.map(String).join('.')) },
});

// ---------------------------------------------------------------- start
export type StartTestResult =
  | { ok: true; status: 200 | 201; body: TestCycleView; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'CONTENT_NOT_TESTABLE'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function startTest(
  deps: TestDeps,
  input: { authSubject: string; contextId: string; idempotencyKey: string; body: unknown },
): Promise<StartTestResult> {
  const parsed = StartTestCycleRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const itemId = parsed.data.learning_item_id;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(START_TEST_ROUTE, {
    context_id: input.contextId,
    learning_item_id: itemId,
  });
  const prior = await replayOf<TestCycleView>(
    deps,
    input.authSubject,
    input.idempotencyKey,
    START_TEST_ROUTE,
    hash,
    now,
  );
  if (prior) return prior.ok ? { ok: true, status: 201, body: prior.body, replayed: true } : prior;

  if (!isUuid(input.contextId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const ctx = await readTestContext(deps.sql, input.authSubject, input.contextId, now);
  if (!ctx) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (ctx.status !== 'active')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'context_not_active' },
    };
  const word = await readWordState(deps.sql, ctx.context_id, itemId);
  if (!word) return { ok: false, code: 'RESOURCE_NOT_FOUND' };

  const rows = await readTestItems(deps.sql, Number(ctx.opened_stage), ctx.context_id);
  const pool = rows.map(toItem);
  const target = pool.find((x) => x.learningItemId === itemId);
  // D-41: перевірка — одне питання каналом, доступним для literacy mode і медіа слова (не обов'язково всі три).
  const available = target
    ? TEST_CHANNELS.filter((ch) => exerciseFor(ch, ctx.literacy_mode, target) !== null)
    : [];
  if (!target || available.length === 0) return { ok: false, code: 'CONTENT_NOT_TESTABLE' };

  let latest = await readLatestCycle(deps.sql, ctx.context_id, itemId);
  if (latest && ms(latest.expires_at) <= nowMs) {
    // §20.11: прострочені PASS → новий повний TEST; lazy-expire (§20.19).
    await expireCycle(deps.sql, latest.test_cycle_id, now);
    latest = null;
  }
  // Активний цикл (оновлена сторінка, інша вкладка) — продовжуємо його, а не створюємо другий (Arch §29).
  if (latest?.state === 'active') {
    const body = await cycleView(
      deps,
      ctx,
      {
        id: latest.test_cycle_id,
        itemId,
        kind: latest.cycle_kind,
        state: 'active',
        version: Number(latest.state_version),
        expiresAt: iso(latest.expires_at),
        required: json<TestChannel[]>(latest.required_channels),
        pending: pendingOf(latest),
        attempts: json<Record<string, number>>(latest.attempts),
      },
      target,
      pool,
    );
    return { ok: true, status: 200, body, replayed: false };
  }
  // §9.4: у TEST — лише READY_FOR_TEST.
  if (word.current_state !== 'ready_for_test')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'not_ready_for_test' },
    };

  const retest = latest?.state === 'needs_relearn' ? latest : null;
  const cycleId = retest ? retest.test_cycle_id : deps.newId();
  // D-46 / ADR-0015 «Перегляд 27.11» (ERRATA E-23): перший цикл — два питання різних типів, EN→UA (переклад) і
  // UA→EN (написання / букви); без одного з них — два різні доступні канали (ТЗ §9.4: було A+B+C; E-21: було одне
  // питання). Листок — лише коли обидва канали PASS. RETEST — лише слабкі канали, поки PASS-вікно дійсне (§20.11).
  const required = retest
    ? json<TestChannel[]>(retest.required_channels)
    : checkChannels(available, cycleId, ['EN_TO_UA', 'UA_TO_EN'] as const);
  const weak = retest
    ? required.filter((ch) => json<Record<string, string>>(retest.channels)[ch] === 'fail')
    : [];
  const expiresAt = retest
    ? iso(retest.expires_at)
    : new Date(nowMs + DEFAULT_CHANNEL_PASS_TTL_HOURS * 3600 * 1000).toISOString();
  const version = retest ? Number(retest.state_version) + 1 : 1;
  const body = await cycleView(
    deps,
    ctx,
    {
      id: cycleId,
      itemId,
      kind: retest ? 'retest' : 'first_test',
      state: 'active',
      version,
      expiresAt,
      required,
      pending: retest ? weak : required,
      attempts: retest ? json<Record<string, number>>(retest.attempts) : {},
    },
    target,
    pool,
  );
  try {
    await startCycle(deps.sql, {
      cycleId,
      contextId: ctx.context_id,
      studentId: ctx.student_id,
      learningItemId: itemId,
      contentVersionId: target.contentVersionId,
      now,
      expiresAt,
      requiredChannels: required,
      retestOf: retest ? { stateVersion: Number(retest.state_version), channels: weak } : null,
      eventId: deps.newId(),
      // Arch App G: TEST_CYCLE_STARTED {test_cycle_id, item_id, required_channels, expires_at, snapshot_versions}.
      eventPayload: {
        test_cycle_id: cycleId,
        item_id: itemId,
        required_channels: retest ? weak : required,
        expires_at: expiresAt,
        cycle_kind: retest ? 'retest' : 'first_test',
        snapshot_versions: {
          content_version_id: target.contentVersionId,
          questions: TEST_QUESTIONS_V1.version,
          timer: TEST_TIMER_V1.version,
          validator: TEST_VALIDATOR_VERSION,
          literacy_mode: ctx.literacy_mode,
        },
      },
      idempotency: idem(
        input.authSubject,
        input.idempotencyKey,
        START_TEST_ROUTE,
        hash,
        201,
        body,
        nowMs,
      ),
    });
  } catch (e) {
    const pg = pgError(e);
    if (pg.code === '23505' || pg.code === '22012')
      return {
        ok: false,
        code: 'STATE_TRANSITION_NOT_ALLOWED',
        details: { reason: 'concurrent_start' },
      };
    throw e;
  }
  return { ok: true, status: 201, body, replayed: false };
}

function idem(
  subject: string,
  key: string,
  route: string,
  hash: string,
  status: number,
  body: unknown,
  nowMs: number,
): IdempotencyWrite {
  return {
    actorSubject: subject,
    key,
    routeFingerprint: route,
    requestHash: hash,
    responseStatus: status,
    responseBody: body,
    expiresAt: idemExpiry(nowMs),
  };
}

// ---------------------------------------------------------------- answer
export type AnswerTestResult =
  | { ok: true; status: 200; body: TestStepResult; replayed: boolean }
  | Fail<
      | 'VALIDATION_ERROR'
      | 'RESOURCE_NOT_FOUND'
      | 'ACTIVITY_EXPIRED'
      | 'COMMAND_STALE_OR_EXPIRED'
      | 'STATE_VERSION_CONFLICT'
      | 'STATE_TRANSITION_NOT_ALLOWED'
      | 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
    >;

export async function answerTest(
  deps: TestDeps,
  input: { authSubject: string; cycleId: string; idempotencyKey: string; body: unknown },
): Promise<AnswerTestResult> {
  const parsed = AnswerTestRequest.safeParse(input.body);
  if (!parsed.success) return validation(parsed.error.issues);
  const b = parsed.data;
  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const hash = await requestHash(ANSWER_TEST_ROUTE, { cycle: input.cycleId, ...b });
  const prior = await replayOf<TestStepResult>(
    deps,
    input.authSubject,
    input.idempotencyKey,
    ANSWER_TEST_ROUTE,
    hash,
    now,
  );
  if (prior) return prior.ok ? { ok: true, status: 200, body: prior.body, replayed: true } : prior;

  if (!isUuid(input.cycleId)) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const c = await readOwnedCycle(deps.sql, input.authSubject, input.cycleId);
  if (!c) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  if (c.state === 'active' && ms(c.expires_at) <= nowMs) {
    await expireCycle(deps.sql, c.test_cycle_id, now);
    return { ok: false, code: 'ACTIVITY_EXPIRED' };
  }
  if (c.state !== 'active')
    return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED', details: { state: c.state } };
  const version = Number(c.state_version);
  if (version !== b.expected_state_version)
    return {
      ok: false,
      code: 'STATE_VERSION_CONFLICT',
      details: { current_state_version: version },
    };

  const attempts = json<Record<string, number>>(c.attempts);
  let channel: TestChannel | null = null;
  for (const ch of pendingOf(c))
    if ((await questionToken(c.test_cycle_id, ch, (attempts[ch] ?? 0) + 1)) === b.question_token)
      channel = ch;
  if (!channel) return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };

  const ctx = await readTestContext(deps.sql, input.authSubject, c.context_id, now);
  if (!ctx) return { ok: false, code: 'RESOURCE_NOT_FOUND' };
  const word = await readWordState(deps.sql, c.context_id, c.learning_item_id);
  if (word?.current_state !== 'ready_for_test')
    return {
      ok: false,
      code: 'STATE_TRANSITION_NOT_ALLOWED',
      details: { reason: 'not_ready_for_test' },
    };
  const pool = (await readTestItems(deps.sql, Number(ctx.opened_stage), ctx.context_id)).map(
    toItem,
  );
  const target = pool.find((x) => x.learningItemId === c.learning_item_id);
  if (!target) return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
  // D-39: та сама вправа, що й у виданому питанні (детерміновано від token).
  const exercise = exerciseForQuestion(channel, ctx.literacy_mode, target, b.question_token, {
    isWord: isEnglishWord,
  })!;
  const limit = await limitFor(deps, ctx, exercise, target.difficultyLevel);
  // §9.10: пізня відповідь не приймається (ліміт + мережевий запас; час видачі не зберігається — N-39).
  const late =
    limit != null &&
    b.response_time_ms != null &&
    b.response_time_ms > limit + TEST_TIMER_V1.lateGraceMs;
  const ev = evaluateTestAnswer(
    target,
    exercise,
    b.timeout
      ? { kind: 'timeout' }
      : b.typed_text !== null
        ? { kind: 'typed', text: b.typed_text }
        : { kind: 'choice', selectedItemId: b.selected_option_id! },
    late,
  );

  // Домен (§20.11): цикл завершується, лише коли записано всі required channels.
  const statuses = json<Record<string, string>>(c.channels);
  const required = json<TestChannel[]>(c.required_channels);
  const passedAtRow = json<Record<string, string>>(c.passed_at);
  const results: Record<string, { result: 'pass' | 'fail'; at: number }> = {};
  for (const ch of required)
    if (statuses[ch] === 'pass' || statuses[ch] === 'fail')
      results[ch] = {
        result: statuses[ch] as 'pass' | 'fail',
        at: passedAtRow[ch] ? ms(passedAtRow[ch]) : nowMs,
      };
  const dom: DomainCycle = {
    state: 'active',
    startedAt: ms(c.started_at),
    expiresAt: ms(c.expires_at),
    requiredChannels: required,
    results,
  };
  const upd = recordChannelResult(
    dom,
    channel,
    ev.correctness === 'correct' ? 'pass' : 'fail',
    nowMs,
  );
  if (!upd.ok) return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
  const finished = upd.cycle.state === 'passed' || upd.cycle.state === 'needs_relearn';
  const passed = upd.cycle.state === 'passed';
  const weak = finished ? (weakChannelsOf(upd.cycle) as TestChannel[]) : [];
  const nextVersion = version + 1;

  const body: TestStepResult = {
    test_cycle_id: c.test_cycle_id,
    state: finished ? (passed ? 'passed' : 'needs_relearn') : 'active',
    state_version: nextVersion,
    answer: { evidence_channel: channel, correctness: ev.correctness },
    cycle_result: finished
      ? {
          result: passed ? 'passed' : 'needs_relearn',
          weak_channels: weak,
          // D-41: невгадане слово не вивчене — знову LEARNING: блок повторення (картки + інша гра) і перевірка.
          word_state: passed ? 'green' : 'learning',
          leaf_appeared: passed,
          english_form: target.english,
          ukrainian_meaning: target.ukrainian,
        }
      : null,
  };
  let completion = null;
  if (finished) {
    const mem = passed
      ? initMemoryState(nowMs, ms(ctx.next_learning_day_at), FSRS6_BASELINE)
      : null;
    const passedAt: Record<string, string> = {};
    for (const [ch, r] of Object.entries(upd.cycle.results))
      if (r.result === 'pass') passedAt[ch] = new Date(r.at).toISOString();
    completion = {
      cycleState: passed ? ('passed' as const) : ('needs_relearn' as const),
      weakChannels: weak,
      passedChannels: passedAt,
      wordState: passed ? ('green' as const) : ('learning' as const),
      // §9.5: pre_reader → oral.
      masteryScope: ctx.literacy_mode === 'pre_reader' ? ('oral' as const) : ('written' as const),
      memory: mem
        ? {
            fsrsState: { ...mem.fsrs, source: 'first_test' },
            difficulty: mem.fsrs.difficulty,
            stability: mem.fsrs.stability,
            dueAt: new Date(mem.dueAt).toISOString(),
            schedulerVersion: mem.schedulerVersion,
            parameterSetVersion: mem.parameterSetVersion,
          }
        : null,
      eventId: deps.newId(),
      // Arch App G: WORD_STATE_CHANGED {context_id, item_id, from_state, to_state, reason}.
      eventPayload: {
        context_id: c.context_id,
        item_id: c.learning_item_id,
        from_state: 'ready_for_test',
        to_state: passed ? 'green' : 'learning',
        reason: passed ? 'test_cycle_passed' : 'test_cycle_needs_relearn',
        test_cycle_id: c.test_cycle_id,
        weak_channels: weak,
      },
    };
  }
  try {
    const { applied } = await commitAnswer(deps.sql, {
      cycleId: c.test_cycle_id,
      contextId: c.context_id,
      studentId: ctx.student_id,
      learningItemId: c.learning_item_id,
      contentVersionId: c.content_version_id,
      expectedStateVersion: version,
      now,
      cycleExpiresAt: iso(c.expires_at),
      answer: {
        answerEventId: deps.newId(),
        questionToken: b.question_token,
        channel,
        exerciseType: exercise,
        sourceKind: c.cycle_kind === 'retest' ? 'retest' : 'test',
        rawAnswer: {
          selected_option_id: b.selected_option_id,
          typed_text: b.typed_text,
          timeout: b.timeout,
          time_limit_ms: limit,
          late,
        },
        normalized: ev.normalized,
        correctness: ev.correctness,
        timerMode: 'adaptive',
        responseTimeMs: b.response_time_ms,
        validatorVersion: TEST_VALIDATOR_VERSION,
        templateId: `${TEST_QUESTIONS_V1.version}:${exercise}`,
      },
      completion,
      answerEventId: deps.newId(),
      // Arch App G: FORMAL_ANSWER_RECORDED {question_token, exercise_type, channel, correctness, versions}.
      answerEventPayload: {
        question_token: b.question_token,
        exercise_type: exercise,
        channel,
        correctness: ev.correctness,
        content_version_id: c.content_version_id,
        template_id: `${TEST_QUESTIONS_V1.version}:${exercise}`,
        validator_version: TEST_VALIDATOR_VERSION,
      },
      idempotency: idem(
        input.authSubject,
        input.idempotencyKey,
        ANSWER_TEST_ROUTE,
        hash,
        200,
        body,
        nowMs,
      ),
    });
    if (!applied) return { ok: false, code: 'STATE_VERSION_CONFLICT' };
  } catch (e) {
    const pg = pgError(e);
    if (pg.code === '23505' || pg.code === '22012')
      return { ok: false, code: 'COMMAND_STALE_OR_EXPIRED' };
    throw e;
  }
  return { ok: true, status: 200, body, replayed: false };
}
