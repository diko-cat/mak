import { randomBytes } from 'node:crypto'
import { ConfigError, loadConfig, loadDotEnv } from '../config.js'
import { createDb } from './client.js'
import { assertSeedAllowed, SeedRefusedError, seedDevData } from './dev-fixtures.js'
import { migrate } from './migrate.js'

/**
 * `npm run db:seed:dev [-- --reset]` — тестовые данные в ЛОКАЛЬНУЮ базу.
 * Отказывает при NODE_ENV=production и для нелокального хоста базы.
 * Пароль аккаунтов — из DEV_SEED_PASSWORD или случайный (выводится один раз).
 */
async function main(): Promise<void> {
  loadDotEnv()
  const config = loadConfig()
  assertSeedAllowed(config)
  const fromEnv = process.env.DEV_SEED_PASSWORD?.trim()
  if (fromEnv && fromEnv.length < 10) throw new SeedRefusedError('DEV_SEED_PASSWORD — минимум 10 символов.')
  const password = fromEnv || randomBytes(12).toString('base64url')

  const db = await createDb(config.databaseUrl)
  try {
    await migrate(db)
    const accounts = await seedDevData(db, { timeZone: config.clinicTimeZone, password, reset: process.argv.includes('--reset') })
    console.info(`Загружены тестовые данные для разработки: ${accounts.length} аккаунтов.`)
    console.table(accounts.map(({ email, role, name }) => ({ email, role, name })))
    console.info(fromEnv ? 'Пароль всех аккаунтов — из DEV_SEED_PASSWORD.' : `Пароль всех аккаунтов (сохраните, больше не покажем): ${password}`)
  } finally {
    await db.close()
  }
}

main().catch((error: unknown) => {
  if (error instanceof SeedRefusedError || error instanceof ConfigError) console.error(`Сид не выполнен: ${error.message}`)
  else console.error(error)
  process.exit(1)
})
