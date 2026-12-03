import {
  type AnswerPracticeCommand,
  type AnswerPracticeResult,
  answerPractice,
} from './answer-practice';
import type { Db } from './db';
import { createFixture } from './fixture';

export interface ScenarioResult {
  name: string;
  ok: boolean;
  ms: number;
  detail: string;
}

type Check = (cond: boolean, msg: string) => void;
export type AnswerFn = (db: Db, c: AnswerPracticeCommand) => Promise<AnswerPracticeResult>;
type Scenario = (db: Db, runId: string, check: Check, answer: AnswerFn) => Promise<string>;

const incorrect = { outcome: 'incorrect' } as const;
const count = async (db: Db, sql: string, params: unknown[]) =>
  Number((await db.query<{ n: string | number }>(sql, params)).rows[0].n);

async function snapshot(db: Db, contextId: string) {
  const r = await db.query<{
    s: string;
    v: string;
    m: string;
    p: string;
    a: string;
    o: string;
    e: string;
  }>(
    `SELECT w.current_state AS s, w.state_version::text AS v, ms.state_version::text AS m, pr.state AS p,
       (SELECT count(*) FROM answer_events WHERE context_id = $1)::text AS a,
       (SELECT count(*) FROM domain_events WHERE context_id = $1)::text AS e,
       (SELECT count(*) FROM outbox_jobs WHERE payload->>'event_id' IN
          (SELECT event_id::text FROM domain_events WHERE context_id = $1))::text AS o
     FROM student_word_states w
     JOIN memory_states ms USING (context_id, learning_item_id)
     JOIN practice_reviews pr ON pr.context_id = w.context_id
     WHERE w.context_id = $1`,
    [contextId],
  );
  return r.rows[0];
}

/**
 * Spike A (Arch v1.6 MIGRATION_GATES; v1.5 DB-01/DB-02). Кожен сценарій має власну фікстуру.
 */
export const SCENARIOS: Record<string, Scenario> = {
  // DB-01 / TV-01: AnswerEvent + StudentWordState + MemoryState + PracticeReview + event + outbox — атомарно.
  async atomic_practice_commit(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    // Затримка одного звернення до БД з цього runtime — щоб відокремити мережу від логіки.
    const rtts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = Date.now();
      await db.query('SELECT 1');
      rtts.push(Date.now() - t0);
    }
    const t0 = Date.now();
    const r = await answer(db, {
      ...f,
      questionToken: crypto.randomUUID(),
      expectedStateVersion: 1,
      answer: incorrect,
      now,
    });
    const commandMs = Date.now() - t0;
    check(r.kind === 'committed', `expected committed, got ${r.kind}`);
    const s = await snapshot(db, f.contextId);
    check(
      s.s === 'suspect' && s.v === '2' && s.m === '2' && s.p === 'completed',
      `state ${JSON.stringify(s)}`,
    );
    check(
      s.a === '1' && s.e === '1' && s.o === '1',
      `rows answer/event/outbox = ${s.a}/${s.e}/${s.o}`,
    );
    const median = [...rtts].sort((a, b) => a - b)[2];
    return `GREEN→SUSPECT; 6 записів в одній транзакції; команда ${commandMs} мс, SELECT 1 медіана ${median} мс`;
  },

  // DB-01: збій після проміжних записів → повний ROLLBACK.
  async rollback_on_failure(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    let threw = false;
    try {
      await answer(db, {
        ...f,
        questionToken: crypto.randomUUID(),
        expectedStateVersion: 1,
        answer: incorrect,
        now,
        failAfterWrites: true,
      });
    } catch {
      threw = true;
    }
    check(threw, 'injected failure did not surface');
    const s = await snapshot(db, f.contextId);
    check(
      s.s === 'green' && s.v === '1' && s.m === '1' && s.p === 'active',
      `state changed: ${JSON.stringify(s)}`,
    );
    check(s.a === '0' && s.e === '0' && s.o === '0', `rows leaked: ${s.a}/${s.e}/${s.o}`);
    return 'нічого не збережено';
  },

  // TV-09: застарілий expected_state_version → конфлікт без мутації.
  async optimistic_conflict(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    const r = await answer(db, {
      ...f,
      questionToken: crypto.randomUUID(),
      expectedStateVersion: 0,
      answer: incorrect,
      now,
    });
    check(r.kind === 'conflict' && r.currentStateVersion === 1, `got ${JSON.stringify(r)}`);
    const s = await snapshot(db, f.contextId);
    check(s.v === '1' && s.a === '0', `mutated: ${JSON.stringify(s)}`);
    return 'STATE_VERSION_CONFLICT, мутацій 0';
  },

  // TV-19 / V16-05: повтор того самого question_token після того, як idempotency-запис «протух» —
  // захищає лише постійний UNIQUE(question_token).
  async token_replay_after_retention(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    const token = crypto.randomUUID();
    const first = await answer(db, {
      ...f,
      questionToken: token,
      expectedStateVersion: 1,
      answer: incorrect,
      now,
    });
    check(first.kind === 'committed', `first ${first.kind}`);
    const replay = await answer(db, {
      ...f,
      questionToken: token,
      expectedStateVersion: 2,
      answer: incorrect,
      now: now + 8 * 86_400_000,
    });
    check(replay.kind === 'duplicate', `replay ${replay.kind}`);
    const n = await count(db, `SELECT count(*) AS n FROM answer_events WHERE question_token = $1`, [
      token,
    ]);
    check(n === 1, `answer_events for token = ${n}`);
    return 'повтор через 8 днів → duplicate, подія одна';
  },

  // TV-26: дві одночасні доставки з однаковим token (обидві пройшли перевірку «немає попередньої»).
  async concurrent_same_token(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    const token = crypto.randomUUID();
    const rs = await Promise.all(
      [1, 2].map(() =>
        answer(db, {
          ...f,
          questionToken: token,
          expectedStateVersion: 1,
          answer: incorrect,
          now,
        }),
      ),
    );
    const kinds = rs.map((r) => r.kind).sort();
    check(kinds.filter((k) => k === 'committed').length === 1, `results ${kinds}`);
    const s = await snapshot(db, f.contextId);
    check(s.a === '1' && s.v === '2', `state ${JSON.stringify(s)}`);
    return `результати: ${kinds.join(', ')}`;
  },

  // Подвійна відправка з різних вкладок (різні token, однаковий expected version): рівно один commit.
  async concurrent_double_submit(db, runId, check, answer) {
    const now = Date.now();
    const f = await createFixture(db, runId, now);
    const rs = await Promise.all(
      [1, 2].map(() =>
        answer(db, {
          ...f,
          questionToken: crypto.randomUUID(),
          expectedStateVersion: 1,
          answer: incorrect,
          now,
        }),
      ),
    );
    const kinds = rs.map((r) => r.kind).sort();
    check(kinds.filter((k) => k === 'committed').length === 1, `results ${kinds}`);
    const s = await snapshot(db, f.contextId);
    check(s.a === '1' && s.v === '2' && s.o === '1', `state ${JSON.stringify(s)}`);
    return `результати: ${kinds.join(', ')}`;
  },

  // DB-02: claim/lease outbox через FOR UPDATE SKIP LOCKED у транзакції — два воркери отримують різні задачі.
  async outbox_skip_locked_claim(db, runId, check) {
    const jobType = `spike_a.claim.${runId}`;
    const ts = new Date().toISOString();
    for (let i = 0; i < 4; i++) {
      await db.query(
        `INSERT INTO outbox_jobs (job_id, job_type, dedupe_key, status, payload, scheduled_at, created_at, updated_at)
         VALUES ($1, $2, $3, 'pending', '{}'::jsonb, $4, $4, $4)`,
        [crypto.randomUUID(), jobType, `${jobType}:${i}`, ts],
      );
    }
    const claim = () =>
      db.tx(async (tx) => {
        const r = await tx.query<{ job_id: string }>(
          `UPDATE outbox_jobs SET status = 'claimed', claim_token = $2, claimed_at = now(),
             lease_until = now() + interval '30 seconds', attempt = attempt + 1, updated_at = now()
           WHERE job_id IN (SELECT job_id FROM outbox_jobs WHERE status = 'pending' AND job_type = $1
                            ORDER BY scheduled_at LIMIT 2 FOR UPDATE SKIP LOCKED)
           RETURNING job_id`,
          [jobType, crypto.randomUUID()],
        );
        await tx.query(`SELECT pg_sleep(0.3)`); // тримаємо блокування, щоб claim'и перетнулися в часі
        return r.rows.map((x) => x.job_id);
      });
    const [a, b] = await Promise.all([claim(), claim()]);
    const overlap = a.filter((x) => b.includes(x));
    check(overlap.length === 0, `overlap ${overlap.length}`);
    check(a.length + b.length === 4, `claimed ${a.length}+${b.length}`);
    return `воркер1=${a.length}, воркер2=${b.length}, перетин=0`;
  },
};

export async function runScenarios(
  db: Db,
  runId: string,
  only?: string[],
  answer: AnswerFn = answerPractice,
): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    if (only && !only.includes(name)) continue;
    const started = Date.now();
    try {
      const failures: string[] = [];
      const detail = await scenario(
        db,
        runId,
        (cond, msg) => {
          if (!cond) failures.push(msg);
        },
        answer,
      );
      out.push({
        name,
        ok: failures.length === 0,
        ms: Date.now() - started,
        detail: failures.length ? failures.join('; ') : detail,
      });
    } catch (e) {
      out.push({
        name,
        ok: false,
        ms: Date.now() - started,
        detail: `error: ${(e as Error).message}`,
      });
    }
  }
  return out;
}
