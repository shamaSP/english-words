/** D-40: посилання учня класу (`/join/<токен>`) і посилання викладача (`/teacher`) — без вибору ролі. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import type { AuthPort } from './auth/port';
import { readEntry } from './entry';
import { Onboarding } from './onboarding/Onboarding';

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

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const CLASS_ID = '1f0e2c3a-5b6d-5e7f-8a9b-0c1d2e3f4a5b';
const STUDENT = {
  user_id: '019a5a3c-0000-7000-8000-000000000011',
  username: 'designer_1',
  display_name: null,
  birth_year: 2005,
  role: 'student',
  account_status: 'active',
  teacher_status: null,
  profile_timezone: 'Europe/Kyiv',
  email: null,
  email_verified: false,
  last_active_context_id: null,
  state_version: 1,
};
const TEACHER = {
  ...STUDENT,
  user_id: '019a5a3c-0000-7000-8000-000000000012',
  username: 'shama_s',
  display_name: 'Шама Сергій',
  birth_year: null,
  role: 'teacher',
  teacher_status: 'active',
};
const CLASS_CONTEXT = {
  context_id: '019a5a3c-0000-7000-8000-000000000013',
  context_type: 'class',
  class_id: CLASS_ID,
  status: 'active',
  literacy_mode: 'independent_reader',
  placement_difficulty: 1,
  opened_stage: 1,
  state_version: 1,
};
const CLASS = { class_id: CLASS_ID, name: 'Дизайнери Д-21', teacher_name: 'Шама Сергій' };
const ISSUED = {
  recovery_method_id: '019a5a3c-0000-7000-8000-000000000014',
  created_at: '2026-11-26T12:00:00.000Z',
  recovery_code: 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-23',
};

function fakeAuth(status: AuthPort['status']): AuthPort {
  return {
    status,
    signIn: vi.fn(async () => ({ ok: true }) as const),
    signUp: vi.fn(async () => ({ ok: true }) as const),
    signOut: vi.fn(async () => {}),
    getToken: async () => 'tok.en.x',
  };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) =>
  json(status, {
    request_id: 'r',
    code,
    message_key: `error.${code.toLowerCase()}`,
    retryable: false,
  });

const PROGRESS = {
  context_id: CLASS_CONTEXT.context_id,
  state_version: 1,
  opened_stage: 1,
  learning_day: '2026-11-26',
  daily_target: 10,
  new_items_today: 0,
  word_counts: {},
  leaves: { green: 0, yellow: 0 },
};
const NEXT = {
  activity_type: 'new_block',
  context_id: CLASS_CONTEXT.context_id,
  state_version: 1,
  algorithm_version: 'session-scheduler-v1',
  payload: { size: 5 },
  active_block: null,
};

describe('entry links', () => {
  it('reads /join/<token> and /teacher', () => {
    expect(readEntry(`/join/${TOKEN}`)).toEqual({ kind: 'join', token: TOKEN });
    expect(readEntry('/teacher')).toEqual({ kind: 'teacher' });
    // Токен пам'ятається до вступу (реєстрація перезавантажує сторінку).
    expect(readEntry('/')).toEqual({ kind: 'join', token: TOKEN });
    sessionStorage.clear();
    expect(readEntry('/')).toBeNull();
    expect(readEntry('/join/short')).toBeNull();
  });
});

describe('student link /join/<token>', () => {
  it('sign-up form for class students; profile without a role choice → join → class HOME with the sign', async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    let created = false;
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (url === '/api/v1/me' && init?.method === 'GET')
        return created ? json(200, STUDENT) : err(404, 'RESOURCE_NOT_FOUND');
      if (url === '/api/v1/me') {
        created = true;
        return json(201, STUDENT);
      }
      if (url === '/api/v1/me/recovery-code') return json(201, ISSUED);
      if (url === '/api/v1/class-joins')
        return json(200, { outcome: 'active', class: CLASS, context: CLASS_CONTEXT });
      if (url.endsWith('/progress'))
        return json(200, {
          context_id: CLASS_CONTEXT.context_id,
          state_version: 1,
          opened_stage: 1,
          learning_day: '2026-11-26',
          daily_target: 10,
          new_items_today: 0,
          word_counts: {},
          leaves: { green: 0, yellow: 0 },
        });
      if (url.endsWith('/next-activity'))
        return json(200, {
          activity_type: 'new_block',
          context_id: CLASS_CONTEXT.context_id,
          state_version: 1,
          algorithm_version: 'session-scheduler-v1',
          payload: { size: 5 },
          active_block: null,
        });
      return err(404, 'RESOURCE_NOT_FOUND');
    }) as unknown as typeof fetch;

    const { unmount } = render(
      <Onboarding
        auth={fakeAuth('signed_out')}
        fetchFn={fetchFn}
        entry={{ kind: 'join', token: TOKEN }}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Реєстрація' })).toBeInTheDocument();
    expect(screen.getByText(/Для учнів класу/)).toBeInTheDocument();
    unmount();

    render(
      <Onboarding
        auth={fakeAuth('signed_in')}
        fetchFn={fetchFn}
        entry={{ kind: 'join', token: TOKEN }}
      />,
    );
    await screen.findByRole('heading', { name: 'Профіль' });
    expect(screen.queryByRole('radio')).toBeNull(); // «учень / викладач» не вибирають
    fireEvent.change(screen.getByLabelText('Рік народження'), { target: { value: '2005' } });
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    await screen.findByRole('heading', { name: 'Код відновлення' });
    fireEvent.click(screen.getByLabelText('Я записав(ла) код'));
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));

    expect(await screen.findByText('Дизайнери Д-21')).toBeInTheDocument();
    expect(screen.getByText('Шама Сергій')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST').map((c) => c.url);
    expect(posts).toEqual(['/api/v1/me', '/api/v1/me/recovery-code', '/api/v1/class-joins']);
    expect(calls.find((c) => c.url === '/api/v1/class-joins')?.body).toEqual({ join_token: TOKEN });
    expect(calls.find((c) => c.url === '/api/v1/me' && c.method === 'POST')?.body).toMatchObject({
      role: 'student',
      birth_year: 2005,
    });
  });

  it('returning student opens the last active class context (GET /contexts)', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url === '/api/v1/me')
        return json(200, { ...STUDENT, last_active_context_id: CLASS_CONTEXT.context_id });
      if (url === '/api/v1/contexts')
        return json(200, [{ context: CLASS_CONTEXT, class: CLASS, last_active: true }]);
      if (url.endsWith('/progress')) return json(200, PROGRESS);
      if (url.endsWith('/next-activity')) return json(200, NEXT);
      return err(404, 'RESOURCE_NOT_FOUND');
    }) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    expect(await screen.findByText('Дизайнери Д-21')).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalledWith('/api/v1/contexts/self', expect.anything());
  });

  it('список контекстів тимчасово недоступний → «ще раз», а не самостійний режим', async () => {
    let failures = 1;
    const fetchFn = vi.fn(async (url: string) => {
      if (url === '/api/v1/me')
        return json(200, { ...STUDENT, last_active_context_id: CLASS_CONTEXT.context_id });
      if (url === '/api/v1/contexts')
        return failures-- > 0
          ? err(503, 'DEPENDENCY_UNAVAILABLE')
          : json(200, [{ context: CLASS_CONTEXT, class: CLASS, last_active: true }]);
      if (url.endsWith('/progress')) return json(200, PROGRESS);
      if (url.endsWith('/next-activity')) return json(200, NEXT);
      return err(404, 'RESOURCE_NOT_FOUND');
    }) as unknown as typeof fetch;
    render(<Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} />);
    fireEvent.click(await screen.findByRole('button', { name: /ще раз/i }));
    expect(await screen.findByText('Дизайнери Д-21')).toBeInTheDocument();
    expect(fetchFn).not.toHaveBeenCalledWith('/api/v1/contexts/self', expect.anything());
  });
});

describe('teacher link /teacher', () => {
  it('profile without a role choice asks for the teacher name', async () => {
    const posts: unknown[] = [];
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return json(201, { ...TEACHER, teacher_status: 'pending' });
      }
      return posts.length
        ? json(200, { ...TEACHER, teacher_status: 'pending' })
        : err(404, 'RESOURCE_NOT_FOUND');
    }) as unknown as typeof fetch;
    render(
      <Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} entry={{ kind: 'teacher' }} />,
    );
    await screen.findByRole('heading', { name: 'Профіль' });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByText(/побачать учні на вивісці класу/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ім’я та прізвище'), {
      target: { value: 'Шама Сергій' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Далі' }));
    expect(await screen.findByRole('heading', { name: 'Заявку надіслано' })).toBeInTheDocument();
    expect(posts[0]).toMatchObject({ role: 'teacher', display_name: 'Шама Сергій' });
  });

  it('active teacher → cabinet with the student link and the class students', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url === '/api/v1/me') return json(200, TEACHER);
      if (url === '/api/v1/teacher/classes')
        return json(200, [
          {
            class_id: CLASS_ID,
            name: 'Дизайнери Д-21',
            description: null,
            academic_year: '2026/2027',
            status: 'active',
            enrollment_open: true,
            state_version: 2,
            student_count: 1,
            word_count: 154,
            categories: [{ slug: 'design', name_uk: 'Дизайн' }],
            join_credential: {
              class_id: CLASS_ID,
              credential_id: '019a5a3c-0000-7000-8000-000000000015',
              join_token: TOKEN,
              created_at: '2026-11-26T12:00:00.000Z',
              class_state_version: 2,
            },
          },
        ]);
      if (url.endsWith('/analytics'))
        return json(200, {
          class_id: CLASS_ID,
          name: 'Дизайнери Д-21',
          word_count: 154,
          students: [
            {
              student_id: STUDENT.user_id,
              username: 'designer_1',
              display_name: null,
              joined_at: '2026-11-26T12:00:00.000Z',
              last_seen_at: null,
              introduced: 5,
              learning: 5,
              green: 0,
              needs_review: 0,
            },
          ],
        });
      return err(404, 'RESOURCE_NOT_FOUND');
    }) as unknown as typeof fetch;
    render(
      <Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} entry={{ kind: 'teacher' }} />,
    );
    expect(await screen.findByRole('heading', { name: 'Кабінет викладача' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Дизайнери Д-21' })).toBeInTheDocument();
    expect(await screen.findByTestId('join-url')).toHaveTextContent(`/join/${TOKEN}`);
    expect(await screen.findByText('designer_1')).toBeInTheDocument();
    await waitFor(() =>
      expect(fetchFn).not.toHaveBeenCalledWith(
        expect.stringContaining('/join-credential/rotate'),
        expect.anything(),
      ),
    );
  });

  it('a student account on the teacher link gets an explanation, not the cabinet', async () => {
    const fetchFn = vi.fn(async () => json(200, STUDENT)) as unknown as typeof fetch;
    render(
      <Onboarding auth={fakeAuth('signed_in')} fetchFn={fetchFn} entry={{ kind: 'teacher' }} />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/лише для акаунта викладача/);
  });
});
