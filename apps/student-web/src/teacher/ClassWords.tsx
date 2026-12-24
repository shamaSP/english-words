/**
 * Слова класу в кабінеті викладача (ERRATA E-29, docs/CLASS_WORD_LISTS_PLAN.md PR-1): перелік бази класу з позначкою
 * «зі звуком / чекає озвучення», звіряння власного списку з базою і — E-33 — додавання знайдених слів до класу та
 * вилучення доданих, і — E-36 — власні слова викладача, яких у базі немає: їх бачить лише цей клас. Зміна діє на майбутні слова учнів; їхній прогрес не змінюється.
 * Атоми — з Design System (Text, Button, StatusMarker, Checkbox, PenFrame); нових кольорів немає.
 */
import {
  type ClassListWord,
  type ClassWordList,
  type ClassWordsChange,
  NewClassWord,
  OWN_WORD_MAX_UKRAINIAN,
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
  TextField,
  color,
  useElementSize,
} from '@ew/design-system';
import { useCallback, useEffect, useId, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';

type Load<T> =
  { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error'; message: string };

const nonEmptyLines = (text: string) => text.split(/\r\n|\r|\n/).filter((l) => l.trim()).length;

/** Навчальний блок — 5 слів; з коротшого списку решту ігор не скласти (ERRATA E-35). */
const FULL_BLOCK = 5;

/** 1 слово, 2 слова, 5 слів. */
export function wordsUk(n: number): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} слово`;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? `${n} слова` : `${n} слів`;
}

function WordTable({
  words,
  pending,
  onRemove,
}: {
  words: readonly ClassListWord[];
  pending: boolean;
  onRemove: (w: ClassListWord) => void;
}) {
  const editable = words.some((w) => w.removable);
  return (
    <div className="tc-table-wrap">
      <table className="tc-table tc-words">
        <thead>
          <tr>
            <th scope="col">Слово</th>
            <th scope="col">Переклад</th>
            <th scope="col">Звук</th>
            {editable && <th scope="col">Дія</th>}
          </tr>
        </thead>
        <tbody>
          {words.map((w) => (
            <tr key={w.learning_item_id}>
              <th scope="row">
                {w.english_form}
                {w.transcription && <span className="tc-muted"> {w.transcription}</span>}
                {w.own && <span className="tc-muted"> · ваше слово</span>}
              </th>
              <td>{w.ukrainian_meaning}</td>
              <td>{w.has_audio ? 'є' : <span className="tc-muted">чекає</span>}</td>
              {editable && (
                <td>
                  {w.removable && (
                    <Button
                      variant="secondary"
                      disabled={pending}
                      aria-label={`Прибрати ${w.english_form} — ${w.ukrainian_meaning}`}
                      onClick={() => onRemove(w)}
                    >
                      Прибрати
                    </Button>
                  )}
                </td>
              )}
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
    hint: 'Зніміть позначку, якщо слово не потрібне.',
  },
  {
    status: 'choose',
    title: 'Кілька значень',
    hint: 'Позначте потрібні значення.',
  },
  {
    status: 'not_found',
    title: 'Немає в базі',
    hint: 'Перевірте написання й переклад: їх побачать учні. Ці слова бачитиме лише цей клас, поки що без звуку. Не вписуйте імен учнів.',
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
          <strong>{m[0].english_form}</strong>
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
          <strong>{line.english_as_written}</strong>
          {line.suggestions.length > 0 && (
            <span className="tc-muted"> · можливо: {line.suggestions.join(', ')}</span>
          )}
        </>
      );
    default:
      return <>{line.input}</>;
  }
}

/** Одразу позначено слова, знайдені однозначно; якщо переклад викладача інший — вирішує він сам. */
function preselected(result: WordListCheck): ReadonlySet<string> {
  return new Set(
    result.lines
      .filter((l) => l.status === 'found' && !l.translation_differs)
      .map((l) => l.matches[0].learning_item_id),
  );
}

/** Рядок, з якого можна зробити власне слово: у базі немає або переклад викладача інший, ніж у базі (E-36). */
const canCreate = (l: WordListLine) =>
  l.status === 'not_found' ||
  (l.translation_differs && (l.status === 'found' || l.status === 'choose'));

/** Чернетка власного слова: переклад можна дописати або виправити просто в результаті перевірки. */
type Draft = { on: boolean; uk: string };

/**
 * Одразу позначено лише слово, якого немає в базі, з перекладом викладача й без підозри на описку. Інше значення
 * наявного слова — тільки за явною позначкою.
 */
function initialDrafts(result: WordListCheck): ReadonlyMap<number, Draft> {
  return new Map(
    result.lines.filter(canCreate).map((l) => [
      l.line_no,
      {
        uk: l.translation ?? '',
        on: l.status === 'not_found' && !!l.translation && l.suggestions.length === 0,
      },
    ]),
  );
}

const draftWord = (l: WordListLine, d: Draft) =>
  NewClassWord.safeParse({ english_form: l.english_as_written, ukrainian_meaning: d.uk });

function OwnWordRow({
  line,
  draft,
  onChange,
}: {
  line: WordListLine;
  draft: Draft;
  onChange: (d: Draft) => void;
}) {
  const bad = draft.on && !draftWord(line, draft).success;
  return (
    <>
      <Checkbox
        label={
          line.status === 'not_found' ? (
            <LineText line={line} />
          ) : (
            'Додати окремо, з моїм перекладом'
          )
        }
        checked={draft.on}
        onChange={(e) => onChange({ ...draft, on: e.target.checked })}
      />
      {(draft.on || line.status === 'not_found') && (
        <TextField
          label={`Переклад: ${line.english_as_written}`}
          value={draft.uk}
          maxLength={OWN_WORD_MAX_UKRAINIAN}
          lang="uk"
          state={bad ? 'error' : 'default'}
          message={bad ? 'Напишіть переклад українською.' : undefined}
          onChange={(e) => {
            const uk = e.target.value;
            // Дописаний переклад і є підтвердженням; стертий — знімає позначку.
            onChange({ uk, on: line.status === 'not_found' && !draft.uk ? !!uk.trim() : draft.on });
          }}
        />
      )}
    </>
  );
}

function CheckResult({
  result,
  wholeBase,
  pending,
  onAdd,
}: {
  result: WordListCheck;
  wholeBase: boolean;
  pending: boolean;
  onAdd: (ids: string[], create: NewClassWord[]) => void;
}) {
  const [picked, setPicked] = useState(() => preselected(result));
  const [drafts, setDrafts] = useState(() => initialDrafts(result));
  const chosen = result.lines.flatMap((l) => {
    const d = drafts.get(l.line_no);
    return d?.on ? [draftWord(l, d)] : [];
  });
  const create = chosen.flatMap((p) => (p.success ? [p.data] : []));
  const incomplete = create.length < chosen.length;
  const total = picked.size + create.length;
  const ownRow = (l: WordListLine) => (
    <OwnWordRow
      line={l}
      draft={drafts.get(l.line_no)!}
      onChange={(d) => setDrafts((m) => new Map(m).set(l.line_no, d))}
    />
  );
  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const s = result.summary;
  const canAdd = s.found_with_audio + s.found_without_audio + s.choose + s.not_found > 0;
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
                  {l.status === 'found' ? (
                    <Checkbox
                      label={<LineText line={l} />}
                      checked={picked.has(l.matches[0].learning_item_id)}
                      onChange={(e) => toggle(l.matches[0].learning_item_id, e.target.checked)}
                    />
                  ) : l.status === 'not_found' ? (
                    ownRow(l)
                  ) : (
                    <LineText line={l} />
                  )}
                  {l.status === 'choose' &&
                    l.matches.map((m) => (
                      <Checkbox
                        key={m.learning_item_id}
                        label={`${m.ukrainian_meaning}${m.in_class ? ' · уже в класі' : m.has_audio ? '' : ' · без звуку'}`}
                        checked={m.in_class || picked.has(m.learning_item_id)}
                        disabled={m.in_class}
                        onChange={(e) => toggle(m.learning_item_id, e.target.checked)}
                      />
                    ))}
                  {l.status !== 'not_found' && canCreate(l) && ownRow(l)}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {canAdd && (
        <>
          {wholeBase && (
            <StatusMarker status="warning">
              Зараз учні цього класу вчать слова з усієї бази. Після додавання нові слова
              братимуться лише зі списку класу.
            </StatusMarker>
          )}
          <div className="tc-actions">
            <Button
              onClick={() => onAdd([...picked], create)}
              disabled={pending || total === 0 || incomplete}
            >
              {pending
                ? 'Зберігаємо…'
                : incomplete
                  ? 'Допишіть переклад'
                  : total === 0
                    ? 'Позначте слова'
                    : `Додати до класу: ${wordsUk(total)}`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

type Change = { add?: string[]; remove?: string[]; create?: NewClassWord[] };

function ListCheck({
  api,
  classId,
  wholeBase,
  pending: saving,
  onChange,
}: {
  api: ApiClient;
  classId: string;
  wholeBase: boolean;
  pending: boolean;
  onChange: (c: Change) => Promise<ClassWordsChange | null>;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WordListCheck | null>(null);
  const [checks, setChecks] = useState(0);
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
    if (r.ok) {
      setResult(r.data);
      setChecks((n) => n + 1);
    } else setError(apiMessage(r.code));
  }

  return (
    <section className="tc-words-check" aria-label="Додати слова зі свого списку">
      <Text as="h3" variant="h3">
        Додати слова зі свого списку
      </Text>
      <label className="ew-text ew-text--body ew-tone--muted" htmlFor={id}>
        Вставте слова, по одному в рядку. Можна з перекладом: poster — плакат. Спершу перевірте
        список, потім додайте слова до класу. Слова, яких немає в базі, теж можна додати — з вашим
        перекладом.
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
      {result && (
        <CheckResult
          key={checks}
          result={result}
          wholeBase={wholeBase}
          pending={saving}
          onAdd={(add, create) =>
            void onChange({ add, create }).then((done) => {
              if (done) {
                setResult(null);
                setText('');
              }
            })
          }
        />
      )}
    </section>
  );
}

export function ClassWords({
  api,
  classId,
  onChanged,
}: {
  api: ApiClient;
  classId: string;
  onChanged?: () => void;
}) {
  const [state, setState] = useState<Load<ClassWordList>>({ status: 'loading' });
  const [open, setOpen] = useState(false);
  const [silentOnly, setSilentOnly] = useState(false);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo?: string } | null>(null);
  /** Ключ невдалої команди: повтор тієї самої зміни йде з тим самим ключем (ТЗ §22.2). */
  const [retry, setRetry] = useState<{ body: string; key: string } | null>(null);

  const change = useCallback(
    async (c: Change, text?: { done: string; undo?: string }) => {
      const body = { add: c.add ?? [], remove: c.remove ?? [], create: c.create ?? [] };
      const signature = JSON.stringify(body);
      const key = retry?.body === signature ? retry.key : newIdempotencyKey();
      setPending(true);
      setError(null);
      setNotice(null);
      const r = await api.command<ClassWordsChange>(
        `/api/v1/teacher/classes/${classId}/word-changes`,
        body,
        key,
      );
      setPending(false);
      if (!r.ok) {
        setRetry({ body: signature, key });
        setError(apiMessage(r.code));
        return null;
      }
      setRetry(null);
      setNotice(
        text
          ? { text: text.done, undo: text.undo }
          : { text: `Додано до класу: ${wordsUk(r.data.added.length)}.` },
      );
      setVersion((v) => v + 1);
      onChanged?.();
      return r.data;
    },
    [api, classId, onChanged, retry],
  );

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
  }, [api, classId, version]);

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
                  ? state.data.uses_whole_base
                    ? 'Списку ще немає: учні вчать слова з усієї бази.'
                    : 'У списку поки немає слів, тож нових слів учні не отримають.'
                  : silent.length === 0
                    ? 'Усі слова озвучено.'
                    : `Зі звуком — ${words.length - silent.length}, чекають озвучення — ${silent.length}. Вони вже в черзі, окремо нічого надсилати не треба. Без звуку слово все одно можна вчити: картки, ігри й перевірка працюють текстом.`}
              </Text>
              {words.length > 0 && words.length < FULL_BLOCK && (
                <StatusMarker status="warning">
                  У списку менше {FULL_BLOCK} слів. Учні зможуть їх вивчити, але в навчанні буде
                  лише одна гра — «Стрибки по платформах». Щоб були всі ігри, додайте щонайменше{' '}
                  {FULL_BLOCK} слів.
                </StatusMarker>
              )}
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
              {open && words.length > 0 && (
                <WordTable
                  words={shown}
                  pending={pending}
                  onRemove={(w) =>
                    void change(
                      { remove: [w.learning_item_id] },
                      {
                        done: `Прибрано «${w.english_form}». Хто вже почав це слово, довчить його.`,
                        undo: w.learning_item_id,
                      },
                    )
                  }
                />
              )}
            </>
          );
        })()}
      {error && <StatusMarker status="error">{error}</StatusMarker>}
      {notice && (
        <div className="tc-actions">
          <StatusMarker status="success">{notice.text}</StatusMarker>
          {notice.undo && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => void change({ add: [notice.undo!] })}
            >
              Повернути
            </Button>
          )}
        </div>
      )}
      <ListCheck
        api={api}
        classId={classId}
        wholeBase={state.status === 'ok' && state.data.uses_whole_base}
        pending={pending}
        onChange={change}
      />
    </section>
  );
}
