import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/application.js'
import { loadConfig, type Config } from '../src/config.js'
import { createDb, type Db } from '../src/db/client.js'
import { assertSeedAllowed, seedDevData } from '../src/db/dev-fixtures.js'
import { migrate } from '../src/db/migrate.js'
import { hashSessionToken } from '../src/http/auth-context.js'

export interface TestContext {
  app: FastifyInstance
  db: Db
  config: Config
  /** Cookie действующей сессии пользователя с этим email. */
  login(email: string): Promise<string>
  close(): Promise<void>
}

/** Приложение на чистой in-memory базе PGlite с тестовыми данными. */
export async function createTestContext(options: { seed?: boolean } = {}): Promise<TestContext> {
  // TEST_DATABASE_URL=postgres://…@localhost/… — прогон на настоящем PostgreSQL (база очищается!).
  const databaseUrl = process.env.TEST_DATABASE_URL || 'pglite:memory'
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: databaseUrl, CLINIC_TIMEZONE: 'Asia/Almaty' })
  assertSeedAllowed(config)
  const db = await createDb(config.databaseUrl)
  await migrate(db)
  if (options.seed !== false) await seedDevData(db, { timeZone: config.clinicTimeZone, password: 'test-password-only', reset: true })
  const app = await buildApp({ config, db })
  return {
    app,
    db,
    config,
    // Сессию создаём напрямую в базе: вход по паролю — отдельный модуль авторизации.
    async login(email) {
      const token = randomBytes(32).toString('base64url')
      await db.query(
        `INSERT INTO sessions (user_id, token_hash, expires_at)
         SELECT id, $2, now() + interval '1 hour' FROM users WHERE email = $1`,
        [email, hashSessionToken(token)],
      )
      return `${config.sessionCookieName}=${token}`
    },
    async close() {
      await app.close()
      await db.close()
    },
  }
}

export async function idOf(db: Db, sql: string, params: unknown[] = []): Promise<string> {
  const [row] = await db.query<{ id: string }>(sql, params)
  if (!row) throw new Error(`Нет строки: ${sql}`)
  return row.id
}
