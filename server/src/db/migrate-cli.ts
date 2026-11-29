import { ConfigError, loadConfig, loadDotEnv } from '../config.js'
import { createDb } from './client.js'
import { migrate } from './migrate.js'

/** `npm run db:migrate` (разработка) и `npm run db:migrate:prod` (после сборки). Только схема, без данных. */
async function main(): Promise<void> {
  loadDotEnv()
  const config = loadConfig()
  const db = await createDb(config.databaseUrl)
  try {
    const applied = await migrate(db)
    console.info(applied.length ? `Применены миграции: ${applied.join(', ')}` : 'Новых миграций нет.')
  } finally {
    await db.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? `Ошибка конфигурации: ${error.message}` : error)
  process.exit(1)
})
