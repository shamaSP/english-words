import { type Jwk, hashRecoveryCode, issuerFromPublishableKey, verifySessionToken } from '@ew/auth';
import { neonHttpClient } from '@ew/db/sql';

interface Env {
  CLERK_PUBLISHABLE_KEY: string;
  CLERK_SECRET_KEY: string;
  DATABASE_URL: string;
  SPIKE_TOKEN: string;
}

/**
 * Spike B (ADR-0004): тимчасовий Worker, лише синтетичні акаунти й гілка Neon `spike-a`.
 *  POST /verify   — перевірка сесійного JWT Clerk (JWKS кешується в ізоляті) → subject
 *  POST /recover  — одноразовий recovery-код: атомарно позначити використаним → новий пароль через Clerk Backend API
 * Службовий доступ — Bearer-токен запуску в заголовку x-spike-token (не плутати з JWT користувача).
 */
let jwksCache: { at: number; keys: Jwk[] } | null = null;

async function jwks(issuer: string): Promise<Jwk[]> {
  if (jwksCache && Date.now() - jwksCache.at < 10 * 60_000) return jwksCache.keys;
  const res = await fetch(`${issuer}/.well-known/jwks.json`);
  if (!res.ok) throw new Error(`jwks ${res.status}`);
  jwksCache = { at: Date.now(), keys: ((await res.json()) as { keys: Jwk[] }).keys };
  return jwksCache.keys;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.headers.get('x-spike-token') !== env.SPIKE_TOKEN || !env.SPIKE_TOKEN) {
      return new Response('unauthorized', { status: 401 });
    }
    const url = new URL(req.url);
    const issuer = issuerFromPublishableKey(env.CLERK_PUBLISHABLE_KEY);

    if (url.pathname === '/verify') {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
      const r = await verifySessionToken(token, {
        issuer,
        authorizedParties: [],
        jwks: await jwks(issuer),
        now: Math.floor(Date.now() / 1000),
      });
      return Response.json(r, { status: r.ok ? 200 : 401 });
    }

    if (url.pathname === '/recover') {
      const body = (await req.json()) as { userId: string; code: string; newPassword: string };
      const hash = await hashRecoveryCode(body.code);
      // Однакова відповідь на «немає користувача» і «невірний код» — без енумерації (v1.6 vector 7).
      const generic = Response.json({ ok: false, code: 'RECOVERY_REJECTED' }, { status: 400 });
      if (!hash) return generic;
      const sql = neonHttpClient(env.DATABASE_URL);
      // Атомарно: код дійсний лише один раз (ТЗ v1.2 §3.1; partial UNIQUE у DDL).
      const rows = await sql.query<{ auth_subject: string }>(
        `UPDATE recovery_methods rm SET used_at = now()
         FROM user_profiles u
         WHERE rm.user_id = u.user_id AND u.user_id = $1 AND rm.method_type = 'recovery_code'
           AND rm.secret_hash = $2 AND rm.used_at IS NULL AND rm.revoked_at IS NULL
         RETURNING u.auth_subject`,
        [body.userId, hash],
      );
      if (!rows.length) return generic;
      const res = await fetch(`https://api.clerk.com/v1/users/${rows[0].auth_subject}`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${env.CLERK_SECRET_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ password: body.newPassword, sign_out_of_other_sessions: true }),
      });
      return Response.json({ ok: res.ok, clerkStatus: res.status }, { status: res.ok ? 200 : 502 });
    }
    return new Response('not found', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
