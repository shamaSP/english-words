/**
 * «Які слова ти щойно вчив?» після гри навчального циклу (D-41, власник 26.11 22:07: «Закінчую гру, відмічаю слова,
 * які вчив, клікаю «Далі»»). Catch і Pop Rush мають цей крок усередині гри (Catch §10.1); для Lane Runner, Platform
 * Jump і Word Wheels його показує обгортка. Лише навчальний крок: нічого не надсилає й не змінює стан слова
 * (LEARN ≠ TEST, ТЗ §22). Варіанти — 5 слів блоку + дистрактори зі слів, яких учень ще не вводив; порядок — від seed.
 * D-52 (власник 02.12 08:17, 09:08): крок обов'язковий — вибір (`onDone(…, picked)`) обгортка надсилає на сервер, який
 * вирішує, чи зараховано гру; вибрано не всі слова — гру не зараховано, далі інша гра.
 */
import { Button, Card, ChoiceOption, Text } from '@ew/design-system';
import { useMemo, useState } from 'react';
import { rng } from './games-progress';

export function WordRecall({
  targets,
  distractors,
  seed,
  onDone,
}: {
  /** Англійські форми слів блоку. */
  targets: readonly string[];
  distractors: readonly string[];
  seed: string;
  /** Скільки слів блоку вибрано правильно, скільки треба, і які саме слова вибрано (англійські форми). */
  onDone: (right: number, need: number, picked: readonly string[]) => void;
}) {
  const options = useMemo(() => {
    const extra = distractors.filter((d) => !targets.includes(d)).slice(0, 12 - targets.length);
    const next = rng(`recall:${seed}`);
    const out = [...new Set([...targets, ...extra])];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }, [targets, distractors, seed]);
  const [picked, setPicked] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const need = targets.length;
  const right = picked.filter((w) => targets.includes(w)).length;
  const toggle = (w: string) =>
    setPicked((p) => (p.includes(w) ? p.filter((x) => x !== w) : p.length < need ? [...p, w] : p));

  return (
    <Card className="st-asmt st-recall" seed={713}>
      <Text as="h1" variant="h2" id="st-recall-title">
        Які слова ти щойно вчив?
      </Text>
      <Text variant="bodyLarge">
        {!checked
          ? `Вибери рівно ${need} ${need === 1 ? 'слово' : need < 5 ? 'слова' : 'слів'}. Вибрано: ${picked.length}/${need}`
          : right >= need
            ? `Правильно ${right} з ${need}. Ці слова тепер чекають перевірки — листки на дереві з’являться після неї.`
            : `Правильно ${right} з ${need}. Треба вибрати всі слова, які ти вчив.`}
      </Text>
      <div className="st-recall__options" role="group" aria-labelledby="st-recall-title">
        {options.map((w) => (
          <ChoiceOption
            key={w}
            lang="en"
            disabled={checked}
            state={
              checked
                ? targets.includes(w)
                  ? 'correct'
                  : picked.includes(w)
                    ? 'wrong'
                    : 'default'
                : picked.includes(w)
                  ? 'selected'
                  : 'default'
            }
            onClick={() => toggle(w)}
          >
            {w}
          </ChoiceOption>
        ))}
      </div>
      {checked ? (
        <Button onClick={() => onDone(right, need, picked)}>Далі</Button>
      ) : (
        <Button disabled={picked.length !== need} onClick={() => setChecked(true)}>
          Готово
        </Button>
      )}
    </Card>
  );
}
