import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../api/client';
import { academicYear, CreateClass } from './CreateClass';

afterEach(cleanup);

const setup = (first: boolean, results: ApiResult<unknown>[]) => {
  const command = vi.fn<ApiClient['command']>(async () => results.shift() as ApiResult<never>);
  const onCreated = vi.fn();
  const api = { command } as unknown as ApiClient;
  render(<CreateClass api={api} first={first} onCreated={onCreated} />);
  return { command, onCreated };
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Створити клас' }));
const ok = { ok: true, status: 201, data: { name: 'Група А-1' } } as ApiResult<unknown>;

describe('CreateClass (E-38)', () => {
  it('opens on demand, sends name and year, reports success and reloads the cabinet', async () => {
    const { command, onCreated } = setup(false, [ok]);
    expect(screen.queryByLabelText('Назва класу')).toBeNull();
    submit();
    type('Назва класу', ' Група А-1 ');
    submit();
    expect(await screen.findByText(/Клас «Група А-1» створено/)).toBeTruthy();
    expect(command).toHaveBeenCalledWith(
      '/api/v1/classes',
      { name: 'Група А-1', academic_year: academicYear() },
      expect.any(String),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Назва класу')).toBeNull();
  });

  it('the first class: the form is open; an empty name or a wrong year is not sent', () => {
    const { command } = setup(true, []);
    submit();
    expect(screen.getByText('Напишіть назву класу.')).toBeTruthy();
    type('Назва класу', 'А');
    type('Навчальний рік', '2026');
    submit();
    expect(screen.getByText(/Напишіть рік так/)).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
  });

  it('retry after a failure uses the same key; a changed form uses a new one', async () => {
    const down = { ok: false, status: 0, code: 'NETWORK', retryable: true } as const;
    const taken = {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      retryable: false,
      details: { reason: 'class_name_taken' },
    } as const;
    const { command, onCreated } = setup(true, [down, taken, ok]);
    type('Назва класу', 'А');
    submit();
    expect(await screen.findByText(/Немає зв’язку/)).toBeTruthy();
    submit();
    expect(await screen.findByText(/Клас із такою назвою у вас уже є/)).toBeTruthy();
    type('Назва класу', 'Б');
    submit();
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const keys = command.mock.calls.map((c) => c[2]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('the academic year starts in July', () => {
    expect(academicYear(new Date(2027, 5, 30))).toBe('2026/2027');
    expect(academicYear(new Date(2027, 6, 1))).toBe('2027/2028');
  });
});
