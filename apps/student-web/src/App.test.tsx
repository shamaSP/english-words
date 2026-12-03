/** Потік першого запуску з фейковим AuthPort і фейковим API (ТЗ §3, §7.6.1, §22). */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import type { AuthPort } from './auth/port';
import { Onboarding } from './onboarding/Onboarding';
import { STEP_A, STEP_B } from './onboarding/literacy-trials';

vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
  width: 300,
  height: 44,
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 300,
  bottom: 44,
  toJSON: () => ({}),
} as DOMRect);

const PROFILE = {
  user_id: '019a5a3c-0000-7000-8000-000000000001',
  username: 'olia_2016',
  display_name: null,
  birth_year: 2016,
  role: 'student',
  account_status: 'active',
  teacher_status: null,
  profile_timezone: 'Europe/Kyiv',
  email: null,
  email_verified: false,
  last_active_context_id: null,
  state_version: 1,
};
const CONTEXT = {
  context_id: '019a5a3c-0000-7000-8000-000000000002',
  context_type: 'self',
  class_id: null,
  status: 'active',
  literacy_mode: 'emerging_reader',
  placement_difficulty: 1,
  opened_stage: 1,
  state_version: 1,
};

/** Новий учень у Self Mode: листків немає, сьогодні нічого не введено, scheduler пропонує блок з 5. */
const PROGRESS = {
  context_id: CONTEXT.context_id,
  state_version: 1,
  opened_stage: 1,
  learning_day: '2026-11-11',
  daily_target: 10,
  new_items_today: 0,
  word_counts: {},
  leaves: { green: 0, yellow: 0 },
};
const NEXT = {
  activity_type: 'new_block',
  context_id: CONTEXT.context_id,
  state_version: 1,
  algorithm_version: 'session-scheduler-v1',
  payload: { size: 5, targetStatus: 'in_progress' },
  active_block: null,
};

const ISSUED = {
  recovery_method_id: '019a5a3c-0000-7000-8000-000000000003',
  created_at: '2026-11-05T21:00:00.000Z',
  recovery_code: 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23',
};

function fakeAuth(status: AuthPort['status'], over: Partial<AuthPort> = {}): AuthPort {
  return {
    status,
    signIn: vi.fn(async () => ({ ok: true }) as const),
    signUp: vi.fn(async () => ({ ok: true }) as const),
    signOut: vi.fn(async () => {}),
    getToken: async () => 'tok.en.x',
    ...over,
  };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string, retryable = false) =>
  json(status, { request_id: 'r', code, message_key: `error.${code.toLowerCase()}`, retryable });

describe('sign in / sign up (ТЗ §3.1)', () => {
  it('signed out → sign-in form; wrong credentials → error message receives focus', async () => {
    const auth = fakeAuth('signed_out', {
      signIn: vi.fn(async () => ({ ok: false, reason: 'invalid_credentials' }) as const),
    });
    render(<Onboarding auth={auth} fetchFn={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Вхід' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Логін'), { target: { value: ' Olia_2016 ' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Увійти' }));
    await screen.findByRole('alert');
    expect(auth.signIn).toHaveBeenCalledWith('olia_2016', 'secret-pass');
    expect(screen.getByRole('alert')).toHaveTextContent('Невірний логін або пароль');
  });

  it('sign-up validates the Arch §11.1 username policy before calling the provider', async () => {
    const auth = fakeAuth('signed_out');
    render(<Onboarding auth={auth} fetchFn={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Зареєструватися/ }));
    fireEvent.change(screen.getByLabelText('Логін'), { target: { value: 'Оля' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'long-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Створити акаунт' }));
    expect(screen.getByLabelText('Логін')).toHaveAttribute('aria-invalid', 'true');
    expect(auth.signUp).not.toHaveBeenCalled();
  });
});

describe('forgot password → recovery code (ТЗ §3.1, ERRATA E-10)', () => {
  it('redeem without a session: no Authorization header; success shows the new code once', async () => {
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        auth: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(String(init?.body)),
      });
      return json(200, { recovery_code: ISSUED.recovery_code });
    }) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_out')} fetchFn={fetchFn} />);
    fireEvent.click(screen.getByRole('button', { name: /Забули пароль/ }));
    await screen.findByRole('heading', { name: 'Відновлення доступу' });
    fireEvent.change(screen.getByLabelText('Логін'), { target: { value: ' Olia_2016 ' } });
    fireEvent.change(screen.getByLabelText('Код відновлення'), { target: { value: 'abcd efgh' } });
    fireEvent.change(screen.getByLabelText('Новий пароль'), { target: { value: 'new-pass-123' } });
    fireEvent.change(screen.getByLabelText('Повтори новий пароль'), {
      target: { value: 'new-pass-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Змінити пароль/ }));
    await screen.findByRole('heading', { name: 'Код відновлення' });
    expect(calls).toEqual([
      {
        url: '/api/v1/recovery/redeem',
        auth: null,
        body: { username: 'olia_2016', recovery_code: 'abcd efgh', new_password: 'new-pass-123' },
      },
    ]);
    expect(screen.getByText(ISSUED.recovery_code)).toBeInTheDocument();
  });

  it('rejection is generic; mismatched passwords are caught before the request', async () => {
    const fetchFn = vi.fn(async () =>
      json(400, {
        request_id: 'r',
        code: 'VALIDATION_ERROR',
        message_key: 'error.validation_error',
        retryable: false,
        details: { reason: 'recovery_rejected' },
      }),
    ) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_out')} fetchFn={fetchFn} />);
    fireEvent.click(screen.getByRole('button', { name: /Забули пароль/ }));
    fireEvent.change(screen.getByLabelText('Логін'), { target: { value: 'olia_2016' } });
    fireEvent.change(screen.getByLabelText('Код відновлення'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('Новий пароль'), { target: { value: 'new-pass-123' } });
    fireEvent.change(screen.getByLabelText('Повтори новий пароль'), {
      target: { value: 'other-pass' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Змінити пароль/ }));
    expect(await screen.findByText('Паролі не збігаються.')).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Повтори новий пароль'), {
      target: { value: 'new-pass-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Змінити пароль/ }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Логін або код відновлення не підходять/)).toBeInTheDocument();
  });
});

describe('first run after sign-in', () => {
  it('404 /me → profile → literacy A 3/3 + B 1/3 → POST contexts/self with the results → ready', async () => {
    const calls: { url: string; method: string; key: string | null; body: unknown }[] = [];
    let profileCreated = false;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        key: h.get('idempotency-key'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      expect(h.get('authorization')).toBe('Bearer tok.en.x');
      if (url === '/api/v1/me' && init?.method === 'GET')
        return profileCreated ? json(200, PROFILE) : err(404, 'RESOURCE_NOT_FOUND');
      if (url === '/api/v1/me') {
        profileCreated = true;
        return json(201, PROFILE);
      }
      if (url === '/api/v1/me/recovery-code') return json(201, ISSUED);
      if (url.endsWith('/progress')) return json(200, PROGRESS);
      if (url.endsWith('/next-activity')) return json(200, NEXT);
      return json(201, CONTEXT);
    }) as unknown as typeof fetch;

    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    await screen.findByRole('heading', { name: 'Профіль' });
    fireEvent.change(screen.getByLabelText('Рік народження'), { target: { value: '2016' } });
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));

    // ТЗ §3.1: код відновлення одразу після створення профілю; далі — лише після підтвердження, що записано.
    await screen.findByRole('heading', { name: 'Код відновлення' });
    expect(screen.getByText(ISSUED.recovery_code)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Далі' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Я записав(ла) код'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));

    for (const t of STEP_A) {
      await screen.findByRole('heading', { name: 'Знайди такий самий' });
      fireEvent.click(screen.getByRole('button', { name: t.stimulus.split('').join(' ') }));
    }
    for (const [i, target] of STEP_B.entries()) {
      await screen.findByRole('heading', { name: 'Напиши так само' });
      fireEvent.change(screen.getByLabelText('Твоя відповідь'), {
        target: { value: i === 0 ? target.toUpperCase() : 'zzz' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    }
    // Готово → головна учня на даних сервера (HOME: «Сьогодні 10 нових слів», дерево без листків).
    expect(await screen.findByRole('link', { name: /Сьогодні 10 нових слів/ })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Дерево слів: 0 вивчених' })).toBeInTheDocument();

    const post = calls.filter((c) => c.method === 'POST');
    expect(post.map((c) => c.url)).toEqual([
      '/api/v1/me',
      '/api/v1/me/recovery-code',
      '/api/v1/contexts/self',
    ]);
    expect(post[0].body).toMatchObject({ role: 'student', birth_year: 2016 });
    expect(post[2].body).toEqual({
      literacy_check: { step_a: [true, true, true], step_b: [true, false, false] },
    });
    expect(post.every((c) => c.key && c.key.length >= 8)).toBe(true);
  });

  it('§22.2: retry after a network error reuses the same Idempotency-Key', async () => {
    const keys: string[] = [];
    let n = 0;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return err(404, 'RESOURCE_NOT_FOUND');
      if (url !== '/api/v1/me') return json(201, ISSUED);
      keys.push(new Headers(init.headers).get('idempotency-key')!);
      if (n++ === 0) throw new TypeError('offline');
      return json(201, PROFILE);
    }) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    await screen.findByRole('heading', { name: 'Профіль' });
    fireEvent.change(screen.getByLabelText('Рік народження'), { target: { value: '2016' } });
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByText(/Немає зв’язку/);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Далі' })));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBe(keys[1]);
  });

  it('suspended → blocked screen without private data (ТЗ §3.3, §22.2)', async () => {
    const fetchFn = vi.fn(async () => err(403, 'FORBIDDEN')) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Доступ до акаунта обмежено');
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).toBeNull();
  });

  it('pending teacher → application screen', async () => {
    const fetchFn = vi.fn(async () =>
      json(200, { ...PROFILE, role: 'teacher', teacher_status: 'pending', birth_year: null }),
    ) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    expect(await screen.findByRole('heading', { name: 'Заявку надіслано' })).toBeInTheDocument();
  });
});
