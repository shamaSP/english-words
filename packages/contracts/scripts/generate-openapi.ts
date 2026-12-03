// Arch v1.4 App F: OpenAPI — згенерований артефакт docs/api/openapi.json, не нормативний документ.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildOpenApi } from '../src/openapi.ts';

const out = new URL('../../../docs/api/openapi.json', import.meta.url);
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, JSON.stringify(buildOpenApi(), null, 2) + '\n');
console.log(`Wrote ${out.pathname}`);
