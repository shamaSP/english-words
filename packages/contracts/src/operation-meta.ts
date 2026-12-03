import type { OperationSpec } from './operations.ts';

/** Похідні ознаки з дослівного тексту Arch v1.4 F.1 (стовпці Write contract / Success). */
export interface OperationMeta {
  readonly requiresIdempotencyKey: boolean;
  readonly requiresExpectedStateVersion: boolean;
  readonly acceptsExpectedVersions: boolean;
  readonly requiresQuestionToken: boolean;
  readonly requiresInteractionToken: boolean;
  readonly cursorPaginated: boolean;
  readonly successStatuses: readonly number[];
  /** Назва схеми відповіді, як у F.1 (напр. `Page<ClassMember>`, `JoinOutcome`). */
  readonly responseSchema: string;
  readonly pathParams: readonly string[];
}

export function operationMeta(op: OperationSpec): OperationMeta {
  const w = op.writeContract;
  const m = /^((?:\d{3}\/)*\d{3})\s+(.+)$/.exec(op.success);
  if (!m) throw new Error(`Unparseable success column for ${op.operationId}: ${op.success}`);
  return {
    requiresIdempotencyKey: w.includes('Idempotency-Key'),
    requiresExpectedStateVersion: w.includes('expected_state_version'),
    acceptsExpectedVersions: w.includes('expected_versions'),
    requiresQuestionToken: w.includes('question_token'),
    requiresInteractionToken: w.includes('interaction_token'),
    cursorPaginated: w.startsWith('cursor'),
    successStatuses: m[1].split('/').map(Number),
    responseSchema: m[2],
    pathParams: [...op.path.matchAll(/\{(\w+)\}/g)].map((x) => x[1]),
  };
}
