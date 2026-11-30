import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

// Vercel использует этот файл как Fastify entrypoint. Локальный запуск остаётся в src/index.ts.
const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))

await configureApp(app, { config, db })

export default app
