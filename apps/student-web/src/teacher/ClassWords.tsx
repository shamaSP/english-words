/**
 * Слова класу в кабінеті викладача (ERRATA E-29, docs/CLASS_WORD_LISTS_PLAN.md PR-1): перелік бази класу з позначкою
 * «зі звуком / чекає озвучення» і звіряння власного списку з базою. Лише читання — нічого не додає й не змінює.
 * Атоми — з Design System (Text, Button, StatusMarker, Checkbox, PenFrame); нових кольорів немає.
 */
import {
  type ClassWord,
  type ClassWordList,
  WORD_LIST_MAX_LINES,
  type WordListCheck,
  type WordListLine,
  type WordListLineStatus,
} from '@ew/contracts/classes';
import {
  Button,
  Checkbox,
  PenFrame,
  StatusMarker,
  Text,
  color,
  useElementSize,
} from '@ew/design-system';
import { useEffect, useId, useState } from 'react';
import type { ApiClient } from '../api/client';
import { apiMessage } from '../api/messages';

type Load<T> =
  { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; message: string };

const nonEmptyLines = (text: string) => text.split(/\r\n|\r|\n/).filter((l) => l.trim()).length;

function WordTable({ words }: { words: readonly ClassWord[] }) {
  return (
    <div className="tc-table-wrap">
      <table className="tc-table tc-words">
        <thead>
          <tr>
            <th scope="col">Слово</th>
            <th scope="col">Переклад</th>
            <th scope="col">Звук</th>
          </tr>
        </thead>
        <tbody>
          {words.map((w) => (
            <tr key={w.learning_item_id}>
              <th scope="row">
                {w.english_form}
                {w.transcription && <span className="tc-muted"> {w.transcription}</span>}
              </th>
              <td>{w.ukrainian_meaning}</td>
              <td>{w.has_audio ? 'є' : <span className="tc-muted">чекає</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const GROUPS: { status: WordListLineStatus; title: string; hint?: string }[] = [
  {
    status: 'found',
    title: 'Є в базі, ще не в класі',
    hint: 'Ці слова можна буде додати до класу.',
  },
  {
    status: 'choose',
    title: 'Кілька значень',
    hint: 'Допишіть переклад після тире, щоб вибрати значення: save — зберігати.',
  },
  {
    status: 'not_found',
    title: 'Немає в базі',
    hint: 'Перевірте написання. Додавати до класу слова, яких немає в базі, поки не можна.',
  },
  { status: 'in_class', title: 'Уже в класі' },
  { status: 'duplicate', title: 'Повтори' },
  {
    status: 'invalid',
    title: 'Не розпізнано',
    hint: 'Спершу — англійське слово чи фраза латиницею (до 60 символів), потім переклад.',
  },
];

function LineText({ line }: { line: WordListLine }) {
  const m = line.matches;
  switch (line.status) {
    case 'found':
      return (
        <>
          <strong>{m[0].english_form}</strong> — {m[0].ukrainian_meaning}
          {line.via_variant && <span className="tc-muted"> · у базі як «{m[0].english_form}»</span>}
          {line.translation_differs && (
            <span className="tc-muted"> · у вас «{line.translation}», у базі інший переклад</span>
          )}
          {!m[0].has_audio && <span className="tc-muted"> · без звуку</span>}
        </>
      );
    case 'choose':
      return (
        <>
          <strong>{m[0].english_form}</strong> — {m.map((x) => x.ukrainian_meaning).join(' / ')}
          {line.translation_differs && (
            <span className="tc-muted"> · «{line.translation}» не збігся з жодним</span>
          )}
        </>
      );
    case 'in_class':
      return (
        <>
          <strong>{m[0].english_form}</strong> — {m.map((x) => x.ukrainian_meaning).join(' / ')}
        </>
      );
    case 'not_found':
      return (
        <>
          <strong>{line.english}</strong>
          {line.suggestions.length > 0 && (
            <span className="tc-muted"> · можливо: {line.suggestions.join(', ')}</span>
          )}
        </>
      );
    default:
      return <>{line.input}</>;
  }
}

function CheckResult({ result }: { result: WordListCheck }) {
  const s = result.summary;
  const facts = [
    s.in_class && `уже в класі — ${s.in_class}`,
    s.found_with_audio && `є в базі зі звуком — ${s.found_with_audio}`,
    s.found_without_audio && `є в базі без звуку — ${s.found_without_audio}`,
    s.choose && `кілька значень — ${s.choose}`,
    s.not_found && `немає в базі — ${s.not_found}`,
    s.duplicate && `повтори — ${s.duplicate}`,
    s.invalid && `не розпізнано — ${s.invalid}`,
  ].filter(Boolean);
  return (
    <div className="tc-check" data-testid="word-list-result">
      <Text>
        Рядків: {s.lines}. {facts.join(', ')}.
      </Text>
      {GROUPS.map((g) => {
        const lines = result.lines.filter((l) => l.status === g.status);
        if (lines.length === 0) return null;
        return (
          <section key={g.status} className="tc-check__group" aria-label={g.title}>
            <Text variant="label">
              {g.title} ({lines.length})
            </Text>
            {g.hint && <Text tone="muted">{g.hint}</Text>}
            <ul className="tc-check__list">
              {lines.map((l) => (
                <li key={l.line_no}>
                  <LineText line={l} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function ListCheck({ api, classId }: { api: ApiClient; classId: string }) {
  const id = useId();
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WordListCheck | null>(null);
  const [box, size] = useElementSize<HTMLDivElement>();
  const lines = nonEmptyLines(text);
  const tooMany = lines > WORD_LIST_MAX_LINES;

  async function check() {
    setPending(true);
    setError(null);
    const r = await api.read<WordListCheck>(`/api/v1/teacher/classes/${classId}/word-list-check`, {
      text,
    });
    setPending(false);
    if (r.ok) setResult(r.data);
    else setError(apiMessage(r.code));
  }

  return (
    <section className="tc-words-check" aria-label="Перевірити свій список">
      <Text as="h3" variant="h3">
        Перевірити свій список
      </Text>
      <label className="ew-text ew-text--body ew-tone--muted" htmlFor={id}>
        Вставте слова, по одному в рядку. Можна з перекладом: poster — плакат. Перевірка нічого не
        змінює: до класу слова поки не додаються.
      </label>
      <div ref={box} className="tc-textarea">
        <PenFrame size={size} seed={917} color={color.ink} weight={1.4} focusRing />
        <textarea
          id={id}
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'poster — плакат\nlayout\ncolour'}
          spellCheck={false}
          autoCapitalize="off"
        />
      </div>
      {tooMany && (
        <StatusMarker status="warning">
          За раз — до {WORD_LIST_MAX_LINES} рядків. Зараз {lines}.
        </StatusMarker>
      )}
      {error && <StatusMarker status="error">{error}</StatusMarker>}
      <div className="tc-actions">
        <Button onClick={() => void check()} disabled={pending || lines === 0 || tooMany}>
          {pending ? 'Перевіряємо…' : 'Перевірити'}
        </Button>
      </div>
      {result && <CheckResult result={result} />}
    </section>
  );
}

export function ClassWords({ api, classId }: { api: ApiClient; classId: string }) {
  const [state, setState] = useState<Load<ClassWordList>>({ status: 'loading' });
  const [open, setOpen] = useState(false);
  const [silentOnly, setSilentOnly] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void api.get<ClassWordList>(`/api/v1/teacher/classes/${classId}/words`).then((r) => {
      if (cancelled) return;
      setState(
        r.ok ? { status: 'ok', data: r.data } : { status: 'error', message: apiMessage(r.code) },
      );
    });
    return () => {
      cancelled = true;
    };
  }, [api, classId]);

  return (
    <section className="tc-words-section" aria-label="Слова класу">
      {state.status === 'loading' && <Text tone="muted">Завантаження слів…</Text>}
      {state.status === 'error' && <StatusMarker status="error">{state.message}</StatusMarker>}
      {state.status === 'ok' &&
        (() => {
          const { words } = state.data;
          const silent = words.filter((w) => !w.has_audio);
          const shown = silentOnly ? silent : words;
          return (
            <>
              <Text as="h3" variant="h3">
                Слова класу ({words.length})
              </Text>
              <Text tone="muted">
                {words.length === 0
                  ? 'У класі поки немає слів.'
                  : silent.length === 0
                    ? 'Усі слова озвучено.'
                    : `Зі звуком — ${words.length - silent.length}, чекають озвучення — ${silent.length}. Без звуку слово все одно можна вчити: картки, ігри й перевірка працюють текстом.`}
              </Text>
              {words.length > 0 && (
                <div className="tc-actions">
                  <Button variant="secondary" onClick={() => setOpen((o) => !o)}>
                    {open ? 'Сховати слова' : 'Показати слова'}
                  </Button>
                </div>
              )}
              {open && silent.length > 0 && (
                <Checkbox
                  label="Лише без звуку"
                  checked={silentOnly}
                  onChange={(e) => setSilentOnly(e.target.checked)}
                />
              )}
              {open && <WordTable words={shown} />}
            </>
          );
        })()}
      <ListCheck api={api} classId={classId} />
    </section>
  );
}
