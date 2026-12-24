/**
 * Картка питання перевірки (ТЗ v1.2 §9.4–9.10; Arch v1.4 F.2 FormalQuestion; ADR-0011, ADR-0012, D-39): вибір, введення,
 * аудіо-варіанти й плитки «Склади з букв» (без таймера). Таймер — з сервера (§9.10); на нулі надсилається timeout.
 * UI не рахує правильність: ✓/× приходять із сервера (ТЗ §22, §9.8). Потік питань веде `check-flow.tsx`.
 */
import type { FormalQuestion, TestStepResult } from '@ew/contracts/test';
import {
  Button,
  Card,
  ChoiceOption,
  type ChoiceState,
  IconButton,
  ProgressMarker,
  Text,
  TextField,
} from '@ew/design-system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { playWordAudio, WordPictogram } from './word-media';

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

/** Питання TEST або PRACTICE — вигляд той самий (ADR-0012). */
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
