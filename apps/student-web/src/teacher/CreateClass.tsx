/** Створення класу викладачем (ТЗ §4.1, §4.3; ERRATA E-38). Слова й посилання для учнів — далі, у картці класу. */
import { CLASS_NAME_MAX, CreateClassRequest, type TeacherClass } from '@ew/contracts/classes';
import { Button, Card, StatusMarker, Text, TextField } from '@ew/design-system';
import { type FormEvent, useRef, useState } from 'react';
import { type ApiClient, newIdempotencyKey } from '../api/client';
import { apiMessage } from '../api/messages';

/** Навчальний рік на дату: з липня — вже наступний. */
export function academicYear(now = new Date()): string {
  const y = now.getFullYear() - (now.getMonth() < 6 ? 1 : 0);
  return `${y}/${y + 1}`;
}

export function CreateClass({
  api,
  first,
  onCreated,
}: {
  api: ApiClient;
  /** Класів ще немає — форма відкрита одразу. */
  first: boolean;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [year, setYear] = useState(academicYear);
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  // Повтор тієї самої форми після збою — той самий ключ, тож другий клас не з'явиться (ТЗ §22.2).
  const sent = useRef<{ body: string; key: string } | null>(null);

  const parsed = CreateClassRequest.safeParse({ name, academic_year: year.trim() || null });
  const bad = (field: string) =>
    checked && !parsed.success && parsed.error.issues.some((i) => i.path[0] === field);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setChecked(true);
    setError(null);
    if (!parsed.success || pending) return;
    const body = JSON.stringify(parsed.data);
    if (sent.current?.body !== body) sent.current = { body, key: newIdempotencyKey() };
    setPending(true);
    const r = await api.command<TeacherClass>('/api/v1/classes', parsed.data, sent.current.key);
    setPending(false);
    if (!r.ok)
      return setError(
        r.details?.reason === 'class_name_taken'
          ? 'Клас із такою назвою у вас уже є. Візьміть іншу назву.'
          : apiMessage(r.code),
      );
    sent.current = null;
    setCreated(r.data.name);
    setOpen(false);
    setName('');
    setChecked(false);
    onCreated();
  }

  return (
    <>
      {created && (
        <div role="status">
          <StatusMarker status="success">
            {`Клас «${created}» створено. Тепер додайте до нього слова й надішліть учням посилання.`}
          </StatusMarker>
        </div>
      )}
      {!open && !first ? (
        <div className="tc-actions">
          <Button
            variant="secondary"
            onClick={() => {
              setCreated(null);
              setOpen(true);
            }}
          >
            Створити клас
          </Button>
        </div>
      ) : (
        <Card className="tc-class" seed={880}>
          <form className="tc-create" aria-label="Новий клас" noValidate onSubmit={submit}>
            <Text as="h2" variant="h1">
              Новий клас
            </Text>
            <TextField
              label="Назва класу"
              value={name}
              maxLength={CLASS_NAME_MAX}
              state={bad('name') ? 'error' : 'default'}
              message={bad('name') ? 'Напишіть назву класу.' : 'Її побачать учні.'}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label="Навчальний рік"
              value={year}
              maxLength={9}
              state={bad('academic_year') ? 'error' : 'default'}
              message={
                bad('academic_year')
                  ? `Напишіть рік так: ${academicYear()}, або залиште поле порожнім.`
                  : undefined
              }
              onChange={(e) => setYear(e.target.value)}
            />
            {error && <StatusMarker status="error">{error}</StatusMarker>}
            <div className="tc-actions">
              <Button type="submit" disabled={pending}>
                {pending ? 'Зачекайте…' : 'Створити клас'}
              </Button>
              {!first && (
                <Button variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
                  Скасувати
                </Button>
              )}
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
