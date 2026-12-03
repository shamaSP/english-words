/**
 * Приймальна перевірка HOME + LEARN на справжньому Neon (HTTP-драйвер, ADR-0003), не в CI:
 *   EW_ACCEPTANCE_DATABASE_URL=<тестова гілка> pnpm --filter @ew/application vitest run test/learning.neon.test.ts
 * Без змінної — пропускається. Створює синтетичного учня (лише тестова гілка, ніколи production).
 */
import { neonHttpClient } from '@ew/db/sql';
import { describe, expect, it } from 'vitest';
import {
  createLearningBlock,
  createProfile,
  ensureSelfContext,
  getContextProgress,
  getNextActivity,
  recordExposure,
  uuidv7,
} from '../src';

const url = process.env.EW_ACCEPTANCE_DATABASE_URL;

describe.skipIf(!url)('HOME + LEARN on Neon (acceptance)', () => {
  it('synthetic student: progress → new_block → 5 real words → same block on reopen', async () => {
    const sql = neonHttpClient(url!);
    const deps = { sql, now: Date.now, newId: () => uuidv7() };
    const subject = `acceptance_${Date.now()}`;
    const p = await createProfile(
      { ...deps, providerUsername: async () => subject },
      {
        authSubject: subject,
        idempotencyKey: `${subject}-p`,
        body: { role: 'student', birth_year: 2014, profile_timezone: 'Europe/Kyiv' },
      },
    );
    expect(p.ok).toBe(true);
    const c = await ensureSelfContext(deps, {
      authSubject: subject,
      idempotencyKey: `${subject}-c`,
      body: { literacy_check: { step_a: [true, true, true], step_b: [true, true, true] } },
    });
    if (!c.ok) throw new Error(c.code);
    const ids = { authSubject: subject, contextId: c.context.context_id };

    const t0 = performance.now();
    const progress = await getContextProgress(deps, ids);
    const next = await getNextActivity(deps, ids);
    const block = await createLearningBlock(deps, {
      ...ids,
      idempotencyKey: `${subject}-b`,
      body: { expected_state_version: c.context.state_version },
    });
    const again = await getNextActivity(deps, ids);
    const after = await getContextProgress(deps, ids);
    const ms = Math.round(performance.now() - t0);

    expect(progress.ok && progress.body.leaves).toEqual({ green: 0, yellow: 0 });
    expect(next.ok && next.body.activity_type).toBe('new_block');
    expect(block.ok).toBe(true);
    if (!block.ok) return;
    expect(block.body.items).toHaveLength(5);
    expect(again.ok && again.body.active_block?.block_id).toBe(block.body.block_id);
    expect(after.ok && after.body.new_items_today).toBe(5);

    // Картки знайомства: 5 фактів → 5 qualified; повтор того самого токена — duplicate (ТЗ §8.5, INV-020).
    const t1 = performance.now();
    const facts = [];
    for (const item of block.body.items) {
      facts.push(
        await recordExposure(deps, {
          authSubject: subject,
          blockId: block.body.block_id,
          idempotencyKey: `${subject}-x-${item.position}`,
          body: {
            source: 'card',
            learning_item_id: item.learning_item_id,
            interaction_token: item.card_interaction_token,
            representation: ['text'],
            assets_loaded: true,
            visible_throughout: true,
          },
        }),
      );
    }
    const cardMs = Math.round(performance.now() - t1);
    expect(facts.every((f) => f.ok && f.body.qualified && f.body.exposure_count === 1)).toBe(true);
    const first = block.body.items[0]!;
    const dup = await recordExposure(deps, {
      authSubject: subject,
      blockId: block.body.block_id,
      idempotencyKey: `${subject}-x-dup`,
      body: {
        source: 'card',
        learning_item_id: first.learning_item_id,
        interaction_token: first.card_interaction_token,
        representation: ['text'],
        assets_loaded: true,
        visible_throughout: true,
      },
    });
    expect(dup.ok && dup.body.rejection_reason).toBe('duplicate_interaction');
    console.log(
      JSON.stringify({
        words: block.body.items.map((i) => `${i.english_form} — ${i.ukrainian_meaning}`),
        total_ms: ms,
        cards_ms: cardMs,
      }),
    );
  }, 60_000);
});
