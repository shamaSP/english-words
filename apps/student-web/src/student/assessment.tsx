/**
 * Екран вхідного контролю (ТЗ v1.2 §10, §9.11; Arch v1.4 F.1 Assessment; ADR-0010).
 * Тексти й порядок екранів — із затвердженого прототипу v4 (вступ → питання → «Готово»), графіка — DS v1.4.
 * UI не ухвалює рішень: питання, правильність, кінець і результат приходять із сервера (ТЗ §22).
 *
 * Незавершений контроль нічого не зберігає (ТЗ §10.3). Оновлення сторінки = перервати спробу (EC-ASMT-008):
 * id сесії цієї вкладки лежить у sessionStorage; після перезавантаження вкладка перериває її й починає заново.
 * Друга вкладка цієї сесії не знає → сервер відповідає ACTIVE_ASSESSMENT_EXISTS (EC-ASMT-010).
 */
import type {
  AssessmentQuestion,
  AssessmentResultView,
  AssessmentSession,
  AssessmentStep,
} from '@ew/contracts/assessment';
import {
  Button,
  Card,
  ChoiceOption,
  type ChoiceState,
  IconButton,
  StatusMarker,
  Text,
} from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';
import { playWordAudio, WordPictogram } from './word-media';
import { playFeedback } from '../games/game-audio';

const storeKey = (contextId: string) => `ew-assessment:${contextId}`;
/** Скільки показувати позначку ✓/× перед наступним питанням (прототип v4: коротка пауза). */
const FEEDBACK_MS = 650;

type Phase =
  | { kind: 'intro' }
  | { kind: 'starting' }
  | { kind: 'question'; session: AssessmentSession; picked: string | null; correct: boolean | null }
  | { kind: 'result'; result: AssessmentResultView }
  | { kind: 'error'; message: string; retry: 'start' | 'none' };

function readStored(contextId: string): { id: string; version: number } | null {
  try {
    const raw = sessionStorage.getItem(storeKey(contextId));
    return raw ? (JSON.parse(raw) as { id: string; version: number }) : null;
  } catch {
    return null;
  }
}
function writeStored(contextId: string, v: { id: string; version: number } | null) {
  try {
    if (v) sessionStorage.setItem(storeKey(contextId), JSON.stringify(v));
    else sessionStorage.removeItem(storeKey(contextId));
  } catch {
    // приватний режим без сховища: перезавантаження просто дочекається завершення сесії (10 хв)
  }
}

export function AssessmentFlow({
  api,
  contextId,
  preReader,
  onDone,
}: {
  api: ApiClient;
  contextId: string;
  preReader: boolean;
  /** Контроль завершено й результат показано — оновити HOME (листки й стартова точка — із сервера). */
  onDone: () => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'intro' });
  const shownAt = useRef(0);
  const busy = useRef(false);

  // EC-ASMT-008: спроба, перервана оновленням сторінки, відкидається повністю.
  useEffect(() => {
    const prev = readStored(contextId);
    if (!prev) return;
    writeStored(contextId, null);
    void api.command(
      `/api/v1/assessment-sessions/${prev.id}/abort`,
      { expected_state_version: prev.version, reason: 'page_reload' },
      newIdempotencyKey(),
    );
  }, [api, contextId]);

  const showQuestion = useCallback(
    (s: AssessmentSession) => {
      writeStored(contextId, { id: s.assessment_session_id, version: s.state_version });
      shownAt.current = performance.now();
      setPhase({ kind: 'question', session: s, picked: null, correct: null });
      // pre_reader: питання — це звук, тож він лунає сам (ТЗ §9.11: без обов'язкового читання).
      const url = s.question?.prompt_audio_url;
      if (url && s.question?.exercise_type === 'AUDIO-IMAGE')
        window.setTimeout(() => playWordAudio(url), 250);
    },
    [contextId],
  );

  const start = useCallback(async () => {
    setPhase({ kind: 'starting' });
    const r = await api.command<AssessmentSession>(
      `/api/v1/contexts/${contextId}/assessment-sessions`,
      {},
      newIdempotencyKey(),
    );
    if (!r.ok) {
      setPhase({
        kind: 'error',
        message: assessmentMessage(r.code),
        retry: 'start',
      });
      return;
    }
    if (r.data.state === 'active' && r.data.question) showQuestion(r.data);
  }, [api, contextId, showQuestion]);

  const answer = useCallback(
    async (optionId: string) => {
      if (phase.kind !== 'question' || phase.picked || busy.current) return;
      const s = phase.session;
      const q = s.question!;
      busy.current = true;
      setPhase({ ...phase, picked: optionId });
      const r = await api.command<AssessmentStep>(
        `/api/v1/assessment-sessions/${s.assessment_session_id}/answers`,
        {
          question_token: q.question_token,
          expected_state_version: s.state_version,
          selected_option_id: optionId,
          timeout: false,
          response_time_ms: Math.min(600_000, Math.round(performance.now() - shownAt.current)),
        },
        newIdempotencyKey(),
      );
      if (!r.ok) {
        busy.current = false;
        writeStored(contextId, null);
        setPhase({
          kind: 'error',
          message: assessmentMessage(r.code),
          retry: 'start',
        });
        return;
      }
      playFeedback(r.data.answer.correct ? 'right' : 'wrong');
      setPhase({ kind: 'question', session: s, picked: optionId, correct: r.data.answer.correct });
      window.setTimeout(() => {
        busy.current = false;
        if (r.data.state === 'completed' && r.data.result) {
          writeStored(contextId, null);
          setPhase({ kind: 'result', result: r.data.result });
        } else if (r.data.question) {
          showQuestion(r.data);
        }
      }, FEEDBACK_MS);
    },
    [api, contextId, phase, showQuestion],
  );

  if (phase.kind === 'intro' || phase.kind === 'starting') {
    return (
      <Card className="st-asmt st-asmt__intro" seed={811}>
        <Text tone="muted">Вхідний контроль</Text>
        <Text as="h1" variant="h2">
          Подивимось, які слова ти вже знаєш
        </Text>
        <Text variant="bodyLarge">
          {preReader
            ? 'Послухай слово й обери картинку. Почнемо з простих слів.'
            : 'Почнемо з простих слів. Просто обирай відповідь, яка здається правильною.'}
        </Text>
        <Button onClick={() => void start()} disabled={phase.kind === 'starting'}>
          {phase.kind === 'starting' ? 'Готую…' : 'Почати'}
        </Button>
      </Card>
    );
  }

  if (phase.kind === 'error') {
    return (
      <Card className="st-asmt" seed={821}>
        <StatusMarker status="error">{phase.message}</StatusMarker>
        {phase.retry === 'start' && (
          <Button variant="secondary" onClick={() => void start()}>
            Почати знову
          </Button>
        )}
      </Card>
    );
  }

  if (phase.kind === 'result') {
    const n = phase.result.green_count;
    return (
      <Card className="st-asmt st-asmt__result" seed={831}>
        <Text tone="muted">Готово</Text>
        <Text as="h1" variant="h2">
          Ми знайшли твою стартову точку
        </Text>
        <Text variant="bodyLarge">
          Тепер гра підбере слова так, щоб почати було легко, а далі поступово ставало цікавіше.
        </Text>
        <Text variant="bodyLarge" tone="success">
          {n === 0
            ? 'Почнемо з самого початку — усі слова будуть новими.'
            : `${n} ${wordsUk(n)} ти вже знаєш — ${n === 1 ? 'воно вже' : 'вони вже'} на твоєму дереві.`}
        </Text>
        {n > 0 && (
          <ul className="st-asmt__known" aria-label="Слова, які ти вже знаєш">
            {phase.result.green_items.map((w) => (
              <li key={w.learning_item_id}>
                <span lang="en">{w.english_form}</span> — {w.ukrainian_meaning}
              </li>
            ))}
          </ul>
        )}
        <Button onClick={onDone}>Продовжити</Button>
      </Card>
    );
  }

  const q = phase.session.question!;
  return (
    <QuestionView
      q={q}
      picked={phase.picked}
      correct={phase.correct}
      onPick={(id) => void answer(id)}
    />
  );
}

/** Повідомлення для кодів, специфічних для контролю; решта — загальні (`apiMessage`). */
function assessmentMessage(code: string): string {
  switch (code) {
    case 'ACTIVE_ASSESSMENT_EXISTS':
      return 'Контроль уже відкрито в іншій вкладці. Заверши його там або спробуй тут за 10 хвилин.';
    case 'ACTIVITY_EXPIRED':
      return 'Контроль перервався через довгу паузу. Почнімо спочатку.';
    case 'STATE_VERSION_CONFLICT':
    case 'COMMAND_STALE_OR_EXPIRED':
      return 'Контроль змінився в іншій вкладці. Почнімо спочатку.';
    case 'CONTENT_NOT_TESTABLE':
      return 'Слова для контролю ще готуються. Загляни трохи згодом.';
    default:
      return apiMessage(code);
  }
}

function wordsUk(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'слово';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'слова';
  return 'слів';
}

function QuestionView({
  q,
  picked,
  correct,
  onPick,
}: {
  q: AssessmentQuestion;
  picked: string | null;
  correct: boolean | null;
  onPick: (optionId: string) => void;
}) {
  const audio = q.prompt_audio_url;
  const image = q.exercise_type === 'AUDIO-IMAGE';
  const stateOf = (id: string): ChoiceState =>
    picked !== id ? 'default' : correct === null ? 'selected' : correct ? 'correct' : 'wrong';
  return (
    <Card className="st-asmt st-asmt__question" seed={840 + q.index}>
      <Text tone="muted">{image ? 'Послухай і обери картинку' : 'Обери переклад'}</Text>
      <div className="st-asmt__prompt">
        {q.prompt_text && (
          <p className="st-asmt__word" lang={q.exercise_type === 'EX-02' ? 'en' : 'uk'}>
            {q.prompt_text}
          </p>
        )}
        {audio && (
          <IconButton
            icon="speaker"
            label={image ? 'Послухати слово ще раз' : 'Послухати'}
            onClick={() => playWordAudio(audio)}
          />
        )}
      </div>
      <div className={`st-asmt__options${image ? ' st-asmt__options--image' : ''}`} role="group">
        {q.options.map((o, i) => (
          <ChoiceOption
            key={o.option_id}
            seed={900 + q.index * 4 + i}
            state={stateOf(o.option_id)}
            disabled={picked !== null && picked !== o.option_id}
            aria-label={image ? `Картинка ${i + 1}` : undefined}
            lang={q.exercise_type === 'EX-01' ? 'en' : undefined}
            onClick={() => onPick(o.option_id)}
          >
            {image && o.image_url ? (
              <WordPictogram src={o.image_url} className="st-asmt__pict" />
            ) : (
              o.text
            )}
          </ChoiceOption>
        ))}
      </div>
    </Card>
  );
}
