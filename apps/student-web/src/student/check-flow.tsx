/**
 * Екран «Перевірити» — перевірка блоку, D-41 / ADR-0015 (власник 26.11; розмір — D-57: ≤ 21 питання): до 20 слів — нові слова блоку (TEST) і вже
 * вивчені (PRACTICE, одне питання, `in_check`). D-46 (27.11): нове слово — два питання різних типів (переклад і
 * написання), листок — лише коли обидва правильні (D-45: до перевірки листків немає). Якщо вивчених менше — усі, що є. Список дає
 * сервер (`GET /check-plan`); правильність, листки й стан слів — лише з сервера (ТЗ §22). Слова йдуть упереміш.
 * Невгадане нове слово листка не отримує й вважається невивченим: картки й інша гра, потім знову перевірка (D-41).
 * Наступні 10 слів — після перевірки.
 */
import type { CheckPlan } from '@ew/contracts/learning';
import type { PracticeResult, PracticeReview } from '@ew/contracts/practice';
import type { FormalQuestion, TestCycle, TestStepResult } from '@ew/contracts/test';
import { Button, Card, StatusMarker, Text } from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { rng } from './games-progress';
import { QuestionCard } from './test-flow';
import { playFeedback } from '../games/game-audio';

const FEEDBACK_MS = 700;
/** План 2.15: після хибної відповіді позначки видно довше — щоб учень встиг побачити, що саме не так. */
const FEEDBACK_WRONG_MS = 1500;

type Verdict = TestStepResult['answer']['correctness'];
type Question = Omit<FormalQuestion, 'test_cycle_id'>;

/**
 * Пункт перевірки: одне питання нового слова (цикл TEST уже розпочато; D-46 — два питання на слово, `q` — номер) або
 * вивчене слово (review відкривається, коли до нього дійшли).
 */
type Entry =
  { kind: 'new'; itemId: string; cycle: TestCycle; q: number } | { kind: 'review'; itemId: string };

interface Outcome {
  kind: 'new' | 'review';
  english: string;
  ukrainian: string;
  correct: boolean;
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'empty' }
  | { kind: 'intro'; plan: CheckPlan }
  | { kind: 'starting' }
  | {
      kind: 'question';
      index: number;
      question: Question;
      review: PracticeReview | null;
      picked: string | null;
      verdict: Verdict | null;
    }
  | { kind: 'missed'; index: number; outcome: Outcome; note: string }
  | { kind: 'result'; outcomes: Outcome[] }
  | { kind: 'error'; message: string; code?: string };

function checkMessage(code: string): string {
  switch (code) {
    case 'ACTIVITY_EXPIRED':
    case 'COMMAND_STALE_OR_EXPIRED':
      return 'Час на це питання минув. Почнімо перевірку знову.';
    case 'STATE_VERSION_CONFLICT':
      return 'Перевірку змінено в іншій вкладці. Почнімо знову.';
    default:
      return apiMessage(code);
  }
}

/**
 * Детерміноване перемішування від seed (ТЗ §20.9; без Math.random): нові й старі слова впереміш. `key` — якщо задано,
 * два пункти з тим самим ключем (два питання одного слова, D-46) по змозі не стоять поруч.
 */
export function mixEntries<T>(all: readonly T[], seed: string, key?: (x: T) => string): T[] {
  const next = rng(`check-order:${seed}`);
  const out = [...all];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  if (key)
    for (let i = 1; i < out.length; i++) {
      if (key(out[i]!) !== key(out[i - 1]!)) continue;
      // Перший пункт далі з іншим ключем переходить на місце i; порядок решти зберігається.
      const j = out.findIndex((x, k) => k > i && key(x) !== key(out[i - 1]!));
      if (j > 0) {
        out.splice(i, 0, ...out.splice(j, 1));
        continue;
      }
      // Далі все з тим самим ключем — переносимо пункт назад, між двома пунктами з іншими ключами.
      const kk = key(out[i]!);
      const p = out.findIndex(
        (x, k) => k < i - 1 && key(x) !== kk && (k === 0 || key(out[k - 1]!) !== kk),
      );
      if (p >= 0) out.splice(p, 0, ...out.splice(i, 1));
    }
  return out;
}

const words = (n: number) =>
  n % 10 === 1 && n % 100 !== 11
    ? 'слово'
    : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
      ? 'слова'
      : 'слів';

export function CheckFlow({
  api,
  contextId,
  onDone,
  onLearn,
}: {
  api: ApiClient;
  contextId: string;
  /** Перевірку завершено — на HOME (листки — із сервера). */
  onDone: () => void;
  /** До наступного блоку слів. */
  onLearn: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  /** План 1.7: «Почати знову» перечитує план перевірки з сервера (стан відповідей — на сервері, нічого не губиться). */
  const [attempt, setAttempt] = useState(0);
  /** План 2.3: скільки питань у цій перевірці (для «Питання N з M»). */
  const [total, setTotal] = useState(0);
  const entries = useRef<Entry[]>([]);
  const outcomes = useRef<Outcome[]>([]);
  const versions = useRef(new Map<string, number>());
  const shownAt = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    void api.get<CheckPlan>(`/api/v1/contexts/${contextId}/check-plan`).then((r) => {
      if (!live) return;
      if (!r.ok) return setPhase({ kind: 'error', message: checkMessage(r.code), code: r.code });
      const n = r.data.new_item_ids.length + r.data.review_item_ids.length;
      setPhase(n === 0 ? { kind: 'empty' } : { kind: 'intro', plan: r.data });
    });
    return () => {
      live = false;
    };
  }, [api, contextId, attempt]);

  /** Показати пункт `index` (для вивченого слова — спершу відкрити review на сервері). */
  const show = useCallback(
    async (index: number) => {
      for (let i = index; i < entries.current.length; i++) {
        const e = entries.current[i]!;
        if (e.kind === 'new') {
          shownAt.current = performance.now();
          setPhase({
            kind: 'question',
            index: i,
            question: e.cycle.questions[e.q]!,
            review: null,
            picked: null,
            verdict: null,
          });
          return;
        }
        const r = await api.command<PracticeReview>(
          `/api/v1/contexts/${contextId}/practice-reviews`,
          { learning_item_id: e.itemId, in_check: true },
          newIdempotencyKey(),
        );
        if (r.ok) {
          shownAt.current = performance.now();
          setPhase({
            kind: 'question',
            index: i,
            question: r.data.question,
            review: r.data,
            picked: null,
            verdict: null,
          });
          return;
        }
        // Слово вже не можна повторювати (інша вкладка, SUSPECT ще чекає) — пропускаємо.
        if (r.code !== 'STATE_TRANSITION_NOT_ALLOWED' && r.code !== 'CONTENT_NOT_TESTABLE') {
          setPhase({ kind: 'error', message: checkMessage(r.code), code: r.code });
          return;
        }
      }
      setPhase({ kind: 'result', outcomes: [...outcomes.current] });
    },
    [api, contextId],
  );

  const start = useCallback(
    async (plan: CheckPlan) => {
      setPhase({ kind: 'starting' });
      outcomes.current = [];
      const fresh: Entry[] = [];
      for (const id of plan.new_item_ids) {
        const r = await api.command<TestCycle>(
          `/api/v1/contexts/${contextId}/test-cycles`,
          { learning_item_id: id },
          newIdempotencyKey(),
        );
        if (r.ok && r.data.questions.length > 0) {
          versions.current.set(r.data.test_cycle_id, r.data.state_version);
          r.data.questions.forEach((_, q) =>
            fresh.push({ kind: 'new', itemId: id, cycle: r.data, q }),
          );
        } else if (
          !r.ok &&
          r.code !== 'STATE_TRANSITION_NOT_ALLOWED' &&
          r.code !== 'CONTENT_NOT_TESTABLE'
        ) {
          setPhase({ kind: 'error', message: checkMessage(r.code), code: r.code });
          return;
        }
      }
      entries.current = mixEntries(
        [...fresh, ...plan.review_item_ids.map((id) => ({ kind: 'review' as const, itemId: id }))],
        [...plan.new_item_ids, ...plan.review_item_ids].join(':'),
        (x) => x.itemId,
      );
      setTotal(entries.current.length);
      await show(0);
    },
    [api, contextId, show],
  );

  const answer = useCallback(
    async (a: { selected_option_id?: string; typed_text?: string; timeout?: boolean }) => {
      if (phase.kind !== 'question' || phase.verdict || busy.current) return;
      busy.current = true;
      const e = entries.current[phase.index]!;
      const picked = a.selected_option_id ?? (a.typed_text ? 'typed' : null);
      setPhase({ ...phase, picked });
      const common = {
        question_token: phase.question.question_token,
        selected_option_id: a.selected_option_id ?? null,
        typed_text: a.typed_text ?? null,
        timeout: a.timeout ?? false,
        response_time_ms: Math.min(600_000, Math.round(performance.now() - shownAt.current)),
      };
      let verdict: Verdict;
      let outcome: Outcome | null;
      let note = '';
      if (e.kind === 'new') {
        const r = await api.command<TestStepResult>(
          `/api/v1/test-cycles/${e.cycle.test_cycle_id}/answers`,
          { ...common, expected_state_version: versions.current.get(e.cycle.test_cycle_id) },
          newIdempotencyKey(),
        );
        if (!r.ok) {
          busy.current = false;
          setPhase({ kind: 'error', message: checkMessage(r.code), code: r.code });
          return;
        }
        versions.current.set(e.cycle.test_cycle_id, r.data.state_version);
        verdict = r.data.answer.correctness;
        const res = r.data.cycle_result;
        // D-46: підсумок слова — лише після останнього з його питань (сервер повертає cycle_result). Проміжна помилка
        // не показує правильної відповіді, щоб не підказати друге питання того ж слова.
        outcome = res
          ? {
              kind: 'new',
              english: res.english_form,
              ukrainian: res.ukrainian_meaning,
              correct: res.leaf_appeared,
            }
          : null;
        note = 'Листка поки немає — це слово ще повчимо в іншій грі й перевіримо знову.';
      } else {
        const rv = phase.review!;
        const r = await api.command<PracticeResult>(
          `/api/v1/practice-reviews/${rv.practice_review_id}/answers`,
          { ...common, expected_state_version: rv.state_version },
          newIdempotencyKey(),
        );
        if (!r.ok) {
          busy.current = false;
          setPhase({ kind: 'error', message: checkMessage(r.code), code: r.code });
          return;
        }
        const ok = r.data.correctness === 'correct' || r.data.correctness === 'soft_error';
        verdict = ok ? 'correct' : r.data.correctness === 'timeout' ? 'timeout' : 'incorrect';
        outcome = {
          kind: 'review',
          english: r.data.english_form,
          ukrainian: r.data.ukrainian_meaning,
          correct: ok,
        };
        note =
          r.data.leaf === 'yellow'
            ? 'Листок пожовк — повторимо це слово найближчим часом.'
            : r.data.word_state === 'fallen' || r.data.word_state === 'learning'
              ? 'Листок упав — це слово доведеться вивчити ще раз.'
              : 'Запам’ятай — скоро спитаю ще раз.';
      }
      if (outcome) outcomes.current.push(outcome);
      // План 1.1: звуковий відгук на кожну відповідь (з перемикачем звуку).
      if (verdict) playFeedback(verdict === 'correct' ? 'right' : 'wrong');
      setPhase({ ...phase, picked, verdict });
      window.setTimeout(
        () => {
          busy.current = false;
          // Помилка — показуємо правильну відповідь, доки учень не натисне «Далі».
          if (!outcome || outcome.correct) void show(phase.index + 1);
          else setPhase({ kind: 'missed', index: phase.index, outcome, note });
        },
        verdict === 'correct' ? FEEDBACK_MS : FEEDBACK_WRONG_MS,
      );
    },
    [api, phase, show],
  );

  if (phase.kind === 'loading' || phase.kind === 'starting')
    return (
      <Text tone="muted" className="st-loading">
        {phase.kind === 'starting' ? 'Готую перевірку…' : 'Завантажую…'}
      </Text>
    );

  if (phase.kind === 'empty')
    return (
      <Card className="st-learn__empty" seed={361}>
        <Text as="h1" variant="h2">
          Перевірити
        </Text>
        <Text variant="bodyLarge">
          Перевірка відкриється, коли ти вивчиш 10 слів: двічі по 5 слів — картки й гра.
        </Text>
        <Button onClick={onLearn}>Вчити</Button>
      </Card>
    );

  if (phase.kind === 'intro') {
    const n = phase.plan.new_item_ids.length;
    const old = phase.plan.review_item_ids.length;
    return (
      <Card className="st-asmt st-asmt__intro" seed={611}>
        <Text tone="muted">Перевірка</Text>
        <Text as="h1" variant="h2">
          Перевіримо {n + old} {words(n + old)}
        </Text>
        <Text variant="bodyLarge">
          {n > 0 && old > 0
            ? `${n} ${n === 1 ? 'нове' : 'нових'} і ${old} вже ${old === 1 ? 'вивчене' : 'вивчених'}. `
            : n > 0
              ? `${n} ${n === 1 ? 'нове слово' : 'нових слів'}. `
              : 'Слова, які ти вже вивчив. '}
          {n > 0
            ? 'На кожне нове слово — два питання: переклад і написання. Обидві відповіді правильні — на дереві з’явиться листок.'
            : 'На кожне слово — одне питання.'}
        </Text>
        <Button onClick={() => void start(phase.plan)}>Почати перевірку</Button>
      </Card>
    );
  }

  if (phase.kind === 'error')
    return (
      <Card className="st-asmt" seed={621}>
        <StatusMarker status="error">{phase.message}</StatusMarker>
        <Button
          onClick={() => {
            setPhase({ kind: 'loading' });
            setAttempt((n) => n + 1);
          }}
        >
          Почати перевірку знову
        </Button>
        <Button variant="secondary" onClick={onDone}>
          На головну
        </Button>
        {phase.code && (
          <Text tone="muted" variant="label">
            {`Код помилки: ${phase.code}`}
          </Text>
        )}
      </Card>
    );

  if (phase.kind === 'missed') {
    const o = phase.outcome;
    return (
      <Card className="st-asmt st-asmt__missed" seed={661}>
        <Text tone="muted">Не так</Text>
        <Text as="h1" variant="h2">
          <span lang="en">{o.english}</span> — {o.ukrainian}
        </Text>
        <Text variant="bodyLarge">{phase.note}</Text>
        <Button onClick={() => void show(phase.index + 1)}>Далі</Button>
      </Card>
    );
  }

  if (phase.kind === 'result') {
    const all = phase.outcomes;
    const leaves = all.filter((o) => o.kind === 'new' && o.correct);
    const later = all.filter((o) => o.kind === 'new' && !o.correct);
    const reviews = all.filter((o) => o.kind === 'review');
    const remembered = reviews.filter((o) => o.correct);
    return (
      <Card className="st-asmt st-asmt__result" seed={631}>
        <Text tone="muted">Перевірку завершено</Text>
        <Text as="h1" variant="h2">
          {leaves.length > 0
            ? `Нових листків: ${leaves.length}`
            : later.length > 0
              ? 'Цього разу без нових листків'
              : `Пам'ятаєш ${remembered.length} з ${reviews.length}`}
        </Text>
        {leaves.length > 0 && (
          <ul className="st-asmt__known" aria-label="Слова, що стали листками">
            {leaves.map((o) => (
              <li key={o.english}>
                <span lang="en">{o.english}</span> — {o.ukrainian}
              </li>
            ))}
          </ul>
        )}
        {later.length > 0 && (
          <Text variant="bodyLarge">
            Ще повчимо в іншій грі й перевіримо знову:{' '}
            {later.map((o, i) => (
              <span key={o.english}>
                {i > 0 && ', '}
                <span lang="en">{o.english}</span>
              </span>
            ))}
            .
          </Text>
        )}
        {reviews.length > 0 && (leaves.length > 0 || later.length > 0) && (
          <Text variant="bodyLarge">
            Вивчені слова: пам’ятаєш {remembered.length} з {reviews.length}.
          </Text>
        )}
        <Button onClick={onDone}>На головну</Button>
        <Button variant="secondary" onClick={onLearn}>
          {later.length > 0 ? 'Повчити ці слова' : 'Вчити нові слова'}
        </Button>
      </Card>
    );
  }

  return (
    <QuestionCard
      key={phase.question.question_token}
      q={phase.question}
      counter={{ n: phase.index + 1, of: total }}
      picked={phase.picked}
      verdict={phase.verdict}
      onAnswer={(a) => void answer(a)}
    />
  );
}
