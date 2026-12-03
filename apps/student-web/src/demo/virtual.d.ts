declare module 'virtual:ew-demo-db' {
  /** Baseline DDL (Arch v1.4 Appendix E). */
  export const DDL: string;
  /** SQL завантаження Stage 1 (seedStatements). */
  export const SEED: string[];
}

declare module 'virtual:ew-demo-upgrades' {
  /** Ідемпотентні дозаписи, що виконуються й на вже засіяній базі (D-31). */
  export const UPGRADES: string[];
}

declare module 'virtual:ew-demo-snapshot' {
  /** Адреса готового знімка бази прототипу (tar.gz каталогу даних PGlite); `null` у тестах. */
  export const SNAPSHOT_URL: string | null;
  /** `pglite.data` у gzip (Cloudflare не стискає `.data`); `null` у тестах. */
  export const FS_BUNDLE_GZ_URL: string | null;
  /** Модулі WASM самого PGlite — щоб компілювати їх паралельно із завантаженням знімка; `null` у тестах. */
  export const PGLITE_WASM_URL: string | null;
  export const INITDB_WASM_URL: string | null;
}

/**
 * `Env.ASSETS` API-воркера має тип Cloudflare `Fetcher` (@cloudflare/workers-types). У прототипі /demo ASSETS не
 * використовується (лише маршрути /api/v1), тож для перевірки типів досить мінімального опису.
 */
interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}
