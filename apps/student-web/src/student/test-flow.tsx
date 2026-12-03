/**
 * Екран TEST (ТЗ v1.2 §9.4–9.10; Arch v1.4 F.1 Test; ADR-0011): усі готові слова в одній сесії. D-39 «Перевірка 2.0»:
 * слова й формати перемішані, те саме слово й той самий формат двічі поспіль не йдуть; «Склади з букв» — плитки
 * без таймера. Таймер — з сервера (§9.10); на нулі
 * надсилається timeout. UI не рахує правильність: ✓/× і листок приходять із сервера (ТЗ §22, §9.8).
 * Оновлення сторінки не втрачає прогрес: startTestCycle повертає активний цикл із питаннями, що лишились.
 */
import type { FormalQuestion, TestCycle, TestStepResult } from '@ew/contracts/test';
import {
  Button,
  Card,
  ChoiceOption,
  type ChoiceState,
  IconButton,
  ProgressMarker,
  StatusMarker,
  Text,
  TextField,
} from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { playWordAudio, WordPictogram } from './word-media';
import { playFeedback } from '../games/game-audio';

const FEEDBACK_MS = 700;

type Outcome = NonNullable<TestStepResult['cycle_result']>;

type Phase =
  | { kind: 'intro' }
  | { kind: 'starting' }
  | {
      kind: 'question';
      queue: FormalQuestion[];
      index: number;
      picked: string | null;
      verdict: TestStepResult['answer']['correctness'] | null;
    }
  | { kind: 'result'; outcomes: Outcome[] }
  | { kind: 'error'; message: string };

/**
 * D-39 п. 2 (дзеркало `interleave` з @ew/domain): перемішати питання кількох слів детерміновано від seed так, щоб
 * те саме слово й той самий формат не йшли двічі поспіль, коли є вибір.
 */
function mixQuestions<T extends { itemId: string; exercise: string }>(all: T[], seed: string): T[] {
  let h = 0x811c9dc5;
  const rnd = () => {
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h = (h + 0x6d2b79f5) >>> 0;
    return h / 4294967296;
  };
  const rest = [...all];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rest[i], rest[j]] = [rest[j]!, rest[i]!];
  }
  const left = (id: string) => rest.filter((q) => q.itemId === id).length;
  const out: T[] = [];
  while (rest.length) {
    const prev = out[out.length - 1];
    const pick = (strict: boolean) => {
      let bi = -1;
      rest.forEach((q, i) => {
        const ok = !prev || (q.itemId !== prev.itemId && (!strict || q.exercise !== prev.exercise));
        if (ok && (bi < 0 || left(q.itemId) > left(rest[bi]!.itemId))) bi = i;
      });
      return bi;
    };
    let i = pick(true);
    if (i < 0) i = pick(false);
    out.push(rest.splice(Math.max(0, i), 1)[0]!);
  }
  return out;
}

function testMessage(code: string): string {
  switch (code) {
    case 'ACTIVITY_EXPIRED':
      return 'Час на перевірку цього слова минув. Почнімо знову.';
    case 'STATE_VERSION_CONFLICT':
    case 'COMMAND_STALE_OR_EXPIRED':
      return 'Перевірку змінено в іншій вкладці. Почнімо знову.';
    case 'CONTENT_NOT_TESTABLE':
      return 'Це слово поки не можна перевірити.';
    case 'STATE_TRANSITION_NOT_ALLOWED':
      return 'Слова ще не готові до перевірки: спершу пограй з ними в ігри.';
    default:
      return apiMessage(code);
  }
}

export function TestFlow({
  api,
  contextId,
  itemIds,
  onDone,
}: {
  api: ApiClient;
  contextId: string;
  /** Готові до TEST слова з next-activity (сервер, §20.8). */
  itemIds: readonly string[];
  /** Сесію завершено — оновити HOME (листки — із сервера). */
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const versions = useRef(new Map<string, number>());
  const outcomes = useRef<Outcome[]>([]);
  const shownAt = useRef(0);
  const busy = useRef(false);

  const start = useCallback(async () => {
    setPhase({ kind: 'starting' });
    outcomes.current = [];
    const cycles: TestCycle[] = [];
    for (const id of itemIds) {
      const r = await api.command<TestCycle>(
        `/api/v1/contexts/${contextId}/test-cycles`,
        { learning_item_id: id },
        newIdempotencyKey(),
      );
      if (r.ok) cycles.push(r.data);
      else if (r.code !== 'STATE_TRANSITION_NOT_ALLOWED' && r.code !== 'CONTENT_NOT_TESTABLE') {
        setPhase({ kind: 'error', message: testMessage(r.code) });
        return;
      }
    }
    for (const c of cycles) versions.current.set(c.test_cycle_id, c.state_version);
    // D-39 п. 2: слова й канали перемішані; те саме слово / формат двічі поспіль не йдуть (§9.4).
    const queue = mixQuestions(
      cycles.flatMap((c) =>
        c.questions.map((q) => ({ q, itemId: c.learning_item_id, exercise: q.exercise_type })),
      ),
      cycles.map((c) => c.test_cycle_id).join(':'),
    ).map((x) => x.q);
    if (queue.length === 0) {
      setPhase({ kind: 'error', message: testMessage('STATE_TRANSITION_NOT_ALLOWED') });
      return;
    }
    shownAt.current = performance.now();
    setPhase({ kind: 'question', queue, index: 0, picked: null, verdict: null });
  }, [api, contextId, itemIds]);

  const answer = useCallback(
    async (a: { selected_option_id?: string; typed_text?: string; timeout?: boolean }) => {
      if (phase.kind !== 'question' || phase.verdict || busy.current) return;
      const q = phase.queue[phase.index]!;
      busy.current = true;
      setPhase({ ...phase, picked: a.selected_option_id ?? (a.timeout ? null : 'typed') });
      const r = await api.command<TestStepResult>(
        `/api/v1/test-cycles/${q.test_cycle_id}/answers`,
        {
          question_token: q.question_token,
          expected_state_version: versions.current.get(q.test_cycle_id),
          selected_option_id: a.selected_option_id ?? null,
          typed_text: a.typed_text ?? null,
          timeout: a.timeout ?? false,
          response_time_ms: Math.min(600_000, Math.round(performance.now() - shownAt.current)),
        },
        newIdempotencyKey(),
      );
      if (!r.ok) {
        busy.current = false;
        setPhase({ kind: 'error', message: testMessage(r.code) });
        return;
      }
      versions.current.set(q.test_cycle_id, r.data.state_version);
      if (r.data.cycle_result) outcomes.current.push(r.data.cycle_result);
      const c = r.data.answer.correctness;
      playFeedback(c === 'correct' ? 'right' : 'wrong');
      setPhase({
        ...phase,
        picked: a.selected_option_id ?? (a.typed_text ? 'typed' : null),
        verdict: r.data.answer.correctness,
      });
      window.setTimeout(() => {
        busy.current = false;
        const next = phase.index + 1;
        if (next >= phase.queue.length) {
          setPhase({ kind: 'result', outcomes: [...outcomes.current] });
        } else {
          shownAt.current = performance.now();
          setPhase({
            kind: 'question',
            queue: phase.queue,
            index: next,
            picked: null,
            verdict: null,
          });
        }
      }, FEEDBACK_MS);
    },
    [api, phase],
  );

  if (phase.kind === 'intro' || phase.kind === 'starting') {
    const n = itemIds.length;
    return (
      <Card className="st-asmt st-asmt__intro" seed={611}>
        <Text tone="muted">Перевірка</Text>
        <Text as="h1" variant="h2">
          {n === 1
            ? 'Одне слово готове до перевірки'
            : `${n} ${n < 5 ? 'слова' : 'слів'} готові до перевірки`}
        </Text>
        <Text variant="bodyLarge">
          Кожне слово перевіримо кількома способами. Пройдеш усі перевірки слова — на дереві
          з'явиться новий листок.
        </Text>
        <Button onClick={() => void start()} disabled={phase.kind === 'starting'}>
          {phase.kind === 'starting' ? 'Готую…' : 'Почати перевірку'}
        </Button>
      </Card>
    );
  }

  if (phase.kind === 'error') {
    return (
      <Card className="st-asmt" seed={621}>
        <StatusMarker status="error">{phase.message}</StatusMarker>
        <Button variant="secondary" onClick={onDone}>
          На головну
        </Button>
      </Card>
    );
  }

  if (phase.kind === 'result') {
    const leaves = phase.outcomes.filter((o) => o.leaf_appeared);
    const again = phase.outcomes.filter((o) => !o.leaf_appeared);
    return (
      <Card className="st-asmt st-asmt__result" seed={631}>
        <Text tone="muted">Перевірку завершено</Text>
        <Text as="h1" variant="h2">
          {leaves.length > 0 ? `Нових листків: ${leaves.length}` : 'Цього разу без нових листків'}
        </Text>
        {leaves.length > 0 && (
          <ul className="st-asmt__known" aria-label="Слова, що стали листками">
            {leaves.map((o) => (
              <li key={o.english_form}>
                <span lang="en">{o.english_form}</span> — {o.ukrainian_meaning}
              </li>
            ))}
          </ul>
        )}
        {again.length > 0 && (
          <Text variant="bodyLarge">
            Ще потренуємо:{' '}
            {again.map((o, i) => (
              <span key={o.english_form}>
                {i > 0 && ', '}
                <span lang="en">{o.english_form}</span>
              </span>
            ))}
            . Пограй з {again.length === 1 ? 'цим словом' : 'цими словами'} — і перевіримо знову.
          </Text>
        )}
        <Button onClick={onDone}>На головну</Button>
      </Card>
    );
  }

  const q = phase.queue[phase.index]!;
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

const TITLES: Record<FormalQuestion['exercise_type'], string> = {
  'EX-01': 'Обери англійське слово',
  'EX-02': 'Обери переклад',
  'EX-03': 'Що на картинці?',
  'EX-06': 'Напиши англійською',
  'AUDIO-UA': 'Послухай і обери переклад',
  'AUDIO-IMAGE': 'Послухай і обери картинку',
  'UA-AUDIO-EN-AUDIO': 'Послухай і знайди це слово англійською',
  'IMAGE-EN-AUDIO': 'Послухай варіанти й обери, що на картинці',
  LETTERS: 'Склади слово з букв',
  SPELLING: 'Як правильно пишеться?',
};

/** Питання TEST/PRACTICE (F.2 FormalQuestion; спільне для обох екранів, ADR-0012). */
export function QuestionCard({
  q,
  picked,
  verdict,
  onAnswer,
  counter,
}: {
  q: Omit<FormalQuestion, 'test_cycle_id'>;
  /** План 2.3: «Питання N з M» — щоб перевірка не здавалась нескінченною. */
  counter?: { n: number; of: number };
  picked: string | null;
  verdict: TestStepResult['answer']['correctness'] | null;
  onAnswer: (a: { selected_option_id?: string; typed_text?: string; timeout?: boolean }) => void;
}) {
  const [typed, setTyped] = useState('');
  const [chosenAudio, setChosenAudio] = useState<string | null>(null);
  const [left, setLeft] = useState(1);
  // §9.6 / план 1.3: якщо питання — лише звук, час іде після першого програвання (а не з появи питання). Якщо звук не
  // програвся (браузер заборонив автозапуск, немає аудіо-рушія) — час однаково стартує, але не раніше ніж за 6 с.
  const audioFirst = !!q.prompt_audio_url && !q.prompt_text && !q.prompt_image_url;
  const [timerOn, setTimerOn] = useState(!audioFirst || typeof Audio === 'undefined');
  const sent = useRef(false);
  const audioOptions =
    q.exercise_type === 'UA-AUDIO-EN-AUDIO' || q.exercise_type === 'IMAGE-EN-AUDIO';

  const send = useCallback(
    (a: { selected_option_id?: string; typed_text?: string; timeout?: boolean }) => {
      if (sent.current) return;
      sent.current = true;
      onAnswer(a);
    },
    [onAnswer],
  );

  // Підказка-аудіо лунає сама для вправ, де питання — звук (EX-05-подібні, §9.6: таймер після першого програвання).
  useEffect(() => {
    const url = q.prompt_audio_url;
    if (!url || q.prompt_text || q.prompt_image_url) return;
    const start = () => setTimerOn(true);
    playWordAudio(url, start);
    const fallback = window.setTimeout(start, 6000);
    return () => window.clearTimeout(fallback);
  }, [q]);

  // §9.10: timer = 0 → timeout.
  useEffect(() => {
    if (!q.time_limit_ms || !timerOn) return;
    const t0 = performance.now();
    const limit = q.time_limit_ms;
    const id = window.setInterval(() => {
      const rest = Math.max(0, 1 - (performance.now() - t0) / limit);
      setLeft(rest);
      if (rest === 0) {
        window.clearInterval(id);
        send({ timeout: true });
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [q, send, timerOn]);
  useEffect(() => {
    if (verdict) sent.current = true;
  }, [verdict]);

  const stateOf = (id: string): ChoiceState =>
    picked !== id
      ? audioOptions && chosenAudio === id && !verdict
        ? 'selected'
        : 'default'
      : verdict === null
        ? 'selected'
        : verdict === 'correct'
          ? 'correct'
          : 'wrong';

  return (
    <Card className="st-asmt st-asmt__question" seed={700 + (q.question_token.charCodeAt(0) % 50)}>
      <Text tone="muted">
        {counter ? `Питання ${counter.n} з ${counter.of} · ` : ''}
        {TITLES[q.exercise_type]}
      </Text>
      {q.time_limit_ms !== null && (
        <ProgressMarker
          value={left}
          label={timerOn ? 'Час на відповідь' : 'Час піде, коли прозвучить слово'}
          seed={41}
        />
      )}
      <div className="st-asmt__prompt">
        {q.prompt_image_url && (
          <WordPictogram src={q.prompt_image_url} className="st-test-q__pict" />
        )}
        {q.prompt_text && (
          <p className="st-asmt__word" lang={q.prompt_lang ?? undefined}>
            {q.prompt_text}
          </p>
        )}
        {q.prompt_audio_url && (
          <IconButton
            icon="speaker"
            label="Послухати"
            onClick={() => playWordAudio(q.prompt_audio_url!, () => setTimerOn(true))}
          />
        )}
      </div>

      {q.input === 'letters' ? (
        <LetterTiles
          letters={q.letters ?? []}
          verdict={verdict}
          onSubmit={(text) => send({ typed_text: text })}
        />
      ) : q.input === 'typed' ? (
        <form
          className="st-test-q__typed"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) send({ typed_text: typed });
          }}
        >
          <TextField
            label="Твоя відповідь"
            lang="en"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={typed}
            disabled={verdict !== null}
            state={verdict === 'correct' ? 'correct' : verdict ? 'error' : 'default'}
            message={verdict && verdict !== 'correct' ? 'Не так' : undefined}
            onChange={(e) => setTyped(e.target.value)}
            autoFocus
          />
          <Button type="submit" disabled={!typed.trim() || verdict !== null}>
            Перевірити
          </Button>
        </form>
      ) : (
        <>
          <div
            className={`st-asmt__options${q.options!.some((o) => o.image_url) ? ' st-asmt__options--image' : ''}`}
            role="group"
          >
            {q.options!.map((o, i) => (
              <ChoiceOption
                key={o.option_id}
                seed={900 + i}
                state={stateOf(o.option_id)}
                disabled={verdict !== null && picked !== o.option_id}
                aria-label={
                  o.text ? undefined : o.image_url ? `Картинка ${i + 1}` : `Варіант ${i + 1}`
                }
                lang={
                  o.text &&
                  (q.exercise_type === 'EX-01' ||
                    q.exercise_type === 'EX-03' ||
                    q.exercise_type === 'SPELLING')
                    ? 'en'
                    : undefined
                }
                onClick={() => {
                  if (audioOptions) {
                    // Аудіо-варіант: торк — прослухати й обрати; відповідь — кнопкою нижче.
                    if (o.audio_url) playWordAudio(o.audio_url);
                    setChosenAudio(o.option_id);
                  } else send({ selected_option_id: o.option_id });
                }}
              >
                {o.image_url ? (
                  <WordPictogram src={o.image_url} className="st-asmt__pict" />
                ) : o.text ? (
                  o.text
                ) : (
                  <span className="st-test-q__audio-opt">Варіант {i + 1}</span>
                )}
              </ChoiceOption>
            ))}
          </div>
          {audioOptions && (
            <Button
              disabled={!chosenAudio || verdict !== null}
              onClick={() => chosenAudio && send({ selected_option_id: chosenAudio })}
            >
              Відповісти
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * D-39 «Склади з букв»: торк по плитці додає букву, торк по складеній букві — повертає її; «Перевірити» надсилає
 * слово (правильність рахує сервер). Без таймера (D-39 п. 4).
 */
function LetterTiles({
  letters,
  verdict,
  onSubmit,
}: {
  letters: readonly string[];
  verdict: TestStepResult['answer']['correctness'] | null;
  onSubmit: (text: string) => void;
}) {
  const [used, setUsed] = useState<number[]>([]);
  const done = verdict !== null;
  const word = used.map((i) => letters[i]).join('');
  return (
    <div className="st-tiles">
      <div
        className={`st-tiles__answer${verdict ? ` st-tiles__answer--${verdict === 'correct' ? 'ok' : 'bad'}` : ''}`}
        lang="en"
        aria-live="polite"
        aria-label={word ? `Складено: ${word}` : 'Ще нічого не складено'}
      >
        {used.length === 0 ? (
          <span className="st-tiles__hint">Торкайся букв по черзі</span>
        ) : (
          used.map((li, k) => (
            <ChoiceOption
              key={`${li}-${k}`}
              seed={500 + li}
              state={verdict === null ? 'selected' : verdict === 'correct' ? 'correct' : 'wrong'}
              disabled={done}
              aria-label={`Прибрати ${letters[li]}`}
              onClick={() => setUsed(used.filter((_, j) => j !== k))}
            >
              {letters[li]}
            </ChoiceOption>
          ))
        )}
      </div>
      <div className="st-tiles__pool" role="group" aria-label="Букви">
        {letters.map((l, i) => (
          <ChoiceOption
            key={i}
            seed={400 + i}
            disabled={done || used.includes(i)}
            lang="en"
            onClick={() => setUsed([...used, i])}
          >
            {used.includes(i) ? '\u00a0' : l}
          </ChoiceOption>
        ))}
      </div>
      <Button disabled={!word || done} onClick={() => onSubmit(word)}>
        Перевірити
      </Button>
    </div>
  );
}
