/**
 * Екран PRACTICE — повторення вивчених слів (ТЗ v1.2 §9.8–9.10, §20.8 кроки 3–4, §20.12; Arch v1.4 F.1 Practice;
 * ADR-0012). Слова, які сервер зараз пропонує повторити (зокрема зараховані вхідним контролем), ідуть по одному:
 * сервер видає питання, перевіряє відповідь і повертає стан листка. Після кожної відповіді наступне слово знову
 * обирає сервер (next-activity) — UI не планує повторення сам.
 */
import type { NextActivitySnapshot } from '@ew/contracts/learning';
import type { PracticeResult, PracticeReview } from '@ew/contracts/practice';
import { Button, Card, StatusMarker, Text } from '@ew/design-system';
import { useCallback, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { QuestionCard } from './test-flow';

const FEEDBACK_MS = 700;
/** Сесія повторення — не довше за цю кількість слів; решту сервер запропонує наступного разу (N-40). */
/** D-39 п. 2: сесія — до 12 питань (було 20, ADR-0012). */
export const PRACTICE_SESSION_MAX = 12;

/** Дії scheduler'а, які веде цей екран (ТЗ §20.8: confirm 80, practice 70). */
export const PRACTICE_ACTIVITIES = ['practice', 'confirm'] as const;
export const isPracticeActivity = (t: string) =>
  (PRACTICE_ACTIVITIES as readonly string[]).includes(t);

type Verdict = 'correct' | 'incorrect' | 'timeout';

type Phase =
  | { kind: 'intro' }
  | { kind: 'starting' }
  | { kind: 'question'; review: PracticeReview; picked: string | null; verdict: Verdict | null }
  | { kind: 'missed'; result: PracticeResult }
  | { kind: 'result'; results: PracticeResult[] }
  | { kind: 'error'; message: string };

function practiceMessage(code: string): string {
  switch (code) {
    case 'ACTIVITY_EXPIRED':
    case 'COMMAND_STALE_OR_EXPIRED':
      return 'Час на це питання минув. Почнімо знову.';
    case 'STATE_VERSION_CONFLICT':
      return 'Повторення змінено в іншій вкладці. Почнімо знову.';
    case 'STATE_TRANSITION_NOT_ALLOWED':
      return 'Зараз немає слів для повторення.';
    case 'CONTENT_NOT_TESTABLE':
      return 'Це слово поки не можна повторити.';
    default:
      return apiMessage(code);
  }
}

export function PracticeFlow({
  api,
  contextId,
  firstItemId,
  onDone,
}: {
  api: ApiClient;
  contextId: string;
  /** Слово з next-activity (`payload.learningItemId`). */
  firstItemId: string;
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const results = useRef<PracticeResult[]>([]);
  const shownAt = useRef(0);
  const busy = useRef(false);

  const open = useCallback(
    async (itemId: string) => {
      const r = await api.command<PracticeReview>(
        `/api/v1/contexts/${contextId}/practice-reviews`,
        { learning_item_id: itemId },
        newIdempotencyKey(),
      );
      if (!r.ok) {
        // Слово вже не на повторенні (інша вкладка) — завершуємо сесію без помилки.
        if (r.code === 'STATE_TRANSITION_NOT_ALLOWED' && results.current.length > 0)
          setPhase({ kind: 'result', results: [...results.current] });
        else setPhase({ kind: 'error', message: practiceMessage(r.code) });
        return;
      }
      shownAt.current = performance.now();
      setPhase({ kind: 'question', review: r.data, picked: null, verdict: null });
    },
    [api, contextId],
  );

  /** Наступне слово обирає сервер (§20.8); інша дія або ліміт сесії — підсумок. */
  const advance = useCallback(async () => {
    if (results.current.length >= PRACTICE_SESSION_MAX) {
      setPhase({ kind: 'result', results: [...results.current] });
      return;
    }
    const n = await api.get<NextActivitySnapshot>(`/api/v1/contexts/${contextId}/next-activity`);
    const id = n.ok ? (n.data.payload.learningItemId as string | undefined) : undefined;
    if (n.ok && isPracticeActivity(n.data.activity_type) && id) await open(id);
    else setPhase({ kind: 'result', results: [...results.current] });
  }, [api, contextId, open]);

  const answer = useCallback(
    async (a: { selected_option_id?: string; typed_text?: string; timeout?: boolean }) => {
      if (phase.kind !== 'question' || phase.verdict || busy.current) return;
      const rv = phase.review;
      busy.current = true;
      setPhase({ ...phase, picked: a.selected_option_id ?? (a.timeout ? null : 'typed') });
      const r = await api.command<PracticeResult>(
        `/api/v1/practice-reviews/${rv.practice_review_id}/answers`,
        {
          question_token: rv.question.question_token,
          expected_state_version: rv.state_version,
          selected_option_id: a.selected_option_id ?? null,
          typed_text: a.typed_text ?? null,
          timeout: a.timeout ?? false,
          response_time_ms: Math.min(600_000, Math.round(performance.now() - shownAt.current)),
        },
        newIdempotencyKey(),
      );
      if (!r.ok) {
        busy.current = false;
        setPhase({ kind: 'error', message: practiceMessage(r.code) });
        return;
      }
      results.current.push(r.data);
      const ok = r.data.correctness === 'correct' || r.data.correctness === 'soft_error';
      setPhase({
        ...phase,
        picked: a.selected_option_id ?? (a.typed_text ? 'typed' : null),
        verdict: ok ? 'correct' : r.data.correctness === 'timeout' ? 'timeout' : 'incorrect',
      });
      window.setTimeout(() => {
        busy.current = false;
        // Помилка — показуємо правильну відповідь, доки учень не натисне «Далі».
        if (ok) void advance();
        else setPhase({ kind: 'missed', result: r.data });
      }, FEEDBACK_MS);
    },
    [api, phase, advance],
  );

  if (phase.kind === 'intro' || phase.kind === 'starting')
    return (
      <Card className="st-asmt st-asmt__intro" seed={641}>
        <Text tone="muted">Повторення</Text>
        <Text as="h1" variant="h2">
          Час повторити вивчені слова
        </Text>
        <Text variant="bodyLarge">
          Ці слова ти вже знаєш — перевіримо, чи вони не забулися. Правильна відповідь тримає листок
          зеленим, а помилка нагадує повторити слово ще раз.
        </Text>
        <Button
          onClick={() => {
            setPhase({ kind: 'starting' });
            results.current = [];
            void open(firstItemId);
          }}
          disabled={phase.kind === 'starting'}
        >
          {phase.kind === 'starting' ? 'Готую…' : 'Почати повторення'}
        </Button>
      </Card>
    );

  if (phase.kind === 'error')
    return (
      <Card className="st-asmt" seed={651}>
        <StatusMarker status="error">{phase.message}</StatusMarker>
        <Button variant="secondary" onClick={onDone}>
          На головну
        </Button>
      </Card>
    );

  if (phase.kind === 'missed') {
    const r = phase.result;
    return (
      <Card className="st-asmt st-asmt__missed" seed={661}>
        <Text tone="muted">{r.correctness === 'timeout' ? 'Час минув' : 'Не так'}</Text>
        <Text as="h1" variant="h2">
          <span lang="en">{r.english_form}</span> — {r.ukrainian_meaning}
        </Text>
        <Text variant="bodyLarge">
          {r.leaf === 'yellow'
            ? 'Листок пожовк — повторимо це слово найближчим часом.'
            : r.word_state === 'fallen' || r.word_state === 'learning'
              ? 'Листок упав — це слово доведеться вивчити ще раз.'
              : 'Запам’ятай — за кілька слів спитаю ще раз.'}
        </Text>
        <Button onClick={() => void advance()}>Далі</Button>
      </Card>
    );
  }

  if (phase.kind === 'result') {
    const all = phase.results;
    const good = all.filter((r) => r.correctness === 'correct' || r.correctness === 'soft_error');
    // Слово могло прозвучати двічі (помилка → confirmation, ТЗ §9.8) — у підсумку один раз.
    const again = [
      ...new Map(
        all.filter((r) => !good.includes(r)).map((r) => [r.english_form, r] as const),
      ).values(),
    ];
    return (
      <Card className="st-asmt st-asmt__result" seed={671}>
        <Text tone="muted">Повторення завершено</Text>
        <Text as="h1" variant="h2">
          {all.length === 0
            ? 'Зараз повторювати нічого'
            : `Пам'ятаєш ${good.length} з ${all.length}`}
        </Text>
        {again.length > 0 && (
          <Text variant="bodyLarge">
            Ще повторимо:{' '}
            {again.map((o, i) => (
              <span key={`${o.practice_review_id}`}>
                {i > 0 && ', '}
                <span lang="en">{o.english_form}</span>
              </span>
            ))}
            .
          </Text>
        )}
        <Button onClick={onDone}>На головну</Button>
      </Card>
    );
  }

  const q = phase.review.question;
  return (
    <QuestionCard
      key={q.question_token}
      q={q}
      picked={phase.picked}
      verdict={phase.verdict}
      onAnswer={(a) => void answer(a)}
    />
  );
}
