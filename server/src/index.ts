import { buildApp } from './application.js'
import { ConfigError, loadConfig, loadDotEnv } from './config.js'
import { createDb } from './db/client.js'
import { migrate } from './db/migrate.js'

async function main(): Promise<void> {
  loadDotEnv()
  const config = loadConfig()
  const db = await createDb(config.databaseUrl)
  if (config.migrateOnStart) {
    const applied = await migrate(db)
    if (applied.length) console.info(`Применены миграции: ${applied.join(', ')}`)
  }
  const app = await buildApp({ config, db })

  const shutdown = async (signal: string) => {
    app.log.info(`${signal}: останавливаем сервер`)
    await app.close()
    await db.close()
    process.exit(0)
  }
  process.once('SIGINT', () => void shutdown('SIGINT'))
  process.once('SIGTERM', () => void shutdown('SIGTERM'))

  await app.listen({ host: config.host, port: config.port })
}

main().catch((error: unknown) => {
  console.error(error instanceof ConfigError ? `Ошибка конфигурации: ${error.message}` : error)
  process.exit(1)
})
