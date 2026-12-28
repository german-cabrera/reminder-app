import { applyD1Migrations, env } from 'cloudflare:test'
import type { D1Migration } from 'cloudflare:test'

declare module 'cloudflare:workers' {
  interface ProvidedEnv {
    TEST_MIGRATIONS: D1Migration[]
  }
}

const { DB, TEST_MIGRATIONS } = env as unknown as {
  DB: D1Database
  TEST_MIGRATIONS: D1Migration[]
}
await applyD1Migrations(DB, TEST_MIGRATIONS)
