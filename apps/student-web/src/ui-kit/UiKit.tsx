/**
 * Внутрішня UI-kit сторінка (Design System v1.3 §0A.3, Changeset 2) — лише для перевірки атомів і visual QA.
 * Адреса: /__ui-kit. Не є продуктовим екраном і не входить у навігацію (§5A.3: нова навігація не вигадується).
 */
import {
  Button,
  Checkbox,
  ChoiceOption,
  Divider,
  GraphPaper,
  Motion,
  type MotionPattern,
  ProgressMarker,
  Radio,
  StatusMarker,
  Text,
  TextField,
  usePresence,
} from '@ew/design-system';
import { useState } from 'react';
import './uikit.css';

/** Приклади руху (DS v1.3 §24: «motion examples»). Кнопка перезапускає патерн зміною key — стан не чекає на анімацію. */
const REPLAYABLE: { pattern: MotionPattern; label: string }[] = [
  { pattern: 'enter', label: 'enter — поява блоку' },
  { pattern: 'success', label: 'success — підтвердження' },
  { pattern: 'errorShake', label: 'errorShake — навчальний фідбек' },
  { pattern: 'grow', label: 'grow — ріст із точки' },
  { pattern: 'levelTransition', label: 'levelTransition — зміна рівня' },
];

function MotionExamples() {
  const [runs, setRuns] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(true);
  const panel = usePresence(open);
  return (
    <>
      {REPLAYABLE.map(({ pattern, label }) => (
        <div className="uikit__motion-row" key={pattern}>
          <Button
            variant="secondary"
            onClick={() => setRuns((r) => ({ ...r, [pattern]: (r[pattern] ?? 0) + 1 }))}
          >
            Показати
          </Button>
          <Motion pattern={pattern} key={runs[pattern] ?? 0}>
            <Text>{label}</Text>
          </Motion>
        </div>
      ))}
      <div className="uikit__motion-row">
        <Button variant="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? 'Сховати' : 'Показати'}
        </Button>
        {panel.mounted && (
          <Motion pattern={panel.phase === 'exiting' ? 'exit' : 'enter'}>
            <Text>exit — зникнення (usePresence)</Text>
          </Motion>
        )}
      </div>
      <div className="uikit__grid">
        {['один', 'два', 'три', 'чотири'].map((t, i) => (
          <Motion pattern="enter" index={i} key={`${t}-${runs.enter ?? 0}`}>
            <ChoiceOption>{t}</ChoiceOption>
          </Motion>
        ))}
      </div>
      <Text tone="muted">
        Каскад: затримка = номер × 40 мс. З увімкненим «зменшенням руху» в системі все з'являється
        одразу.
      </Text>
    </>
  );
}

export default function UiKit() {
  return (
    <GraphPaper className="ew-root uikit">
      <main className="uikit__page">
        <Text as="h1" variant="display">
          UI kit
        </Text>
        <Text tone="muted">Design System v1.3 · Changeset 2 · атоми</Text>

        <section className="uikit__section" aria-labelledby="uk-btn">
          <Text as="h2" variant="label" id="uk-btn">
            A04 Button
          </Text>
          <div className="uikit__row">
            <Button>Почати</Button>
            <Button variant="secondary">Пропустити</Button>
          </div>
          <div className="uikit__row">
            <Button variant="destructive">Видалити</Button>
            <Button disabled>Недоступно</Button>
          </div>
        </section>

        <Divider seed={11} />

        <section className="uikit__section" aria-labelledby="uk-in">
          <Text as="h2" variant="label" id="uk-in">
            A05 Input
          </Text>
          <TextField label="Логін" hint="Латиниця, цифри та _" placeholder="olia_2016" />
          <TextField
            label="Рік народження"
            defaultValue="2016"
            state="correct"
            inputMode="numeric"
          />
          <TextField
            label="Код відновлення"
            defaultValue="ABCD-123"
            state="error"
            message="Код не підходить. Перевірте й спробуйте ще раз."
          />
          <TextField label="Електронна пошта" disabled placeholder="необов'язково" />
        </section>

        <Divider seed={12} />

        <section className="uikit__section" aria-labelledby="uk-sel">
          <Text as="h2" variant="label" id="uk-sel">
            A06 Selection
          </Text>
          <Radio name="role" label="Учень" defaultChecked />
          <Radio name="role" label="Викладач" />
          <Checkbox label="Запам'ятати мене" defaultChecked />
          <div className="uikit__grid">
            <ChoiceOption>apple</ChoiceOption>
            <ChoiceOption state="selected">pear</ChoiceOption>
            <ChoiceOption state="correct">apple</ChoiceOption>
            <ChoiceOption state="wrong">aplpe</ChoiceOption>
          </div>
        </section>

        <Divider seed={13} />

        <section className="uikit__section" aria-labelledby="uk-st">
          <Text as="h2" variant="label" id="uk-st">
            A07 Status · A11 Progress
          </Text>
          <StatusMarker status="success">Профіль створено</StatusMarker>
          <StatusMarker status="warning">Перевірте з'єднання з інтернетом</StatusMarker>
          <StatusMarker status="error">Невірний логін або пароль</StatusMarker>
          <ProgressMarker value={0.6} label="Прогрес блоку" />
        </section>

        <Divider seed={14} />

        <section className="uikit__section" aria-labelledby="uk-mo">
          <Text as="h2" variant="label" id="uk-mo">
            06 Motion (§10)
          </Text>
          <MotionExamples />
        </section>
      </main>
    </GraphPaper>
  );
}
