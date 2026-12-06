import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildApp } from './src/application.js'
import { loadConfig } from './src/config.js'
import { createPostgresDb } from './src/db/postgres-client.js'

type ClinicApi = Awaited<ReturnType<typeof createApi>>
let appPromise: Promise<ClinicApi> | undefined

if (process.env.VERCEL && process.env.VERCEL_ENV !== 'development') {
  process.env.NODE_ENV = 'production'
}

async function createApi() {
  const config = loadConfig()
  const db = createPostgresDb(config.databaseUrl)
  const app = await buildApp({ config, db })
  await app.ready()
  return app
}

function respondUnavailable(res: ServerResponse, code: string, message: string): void {
  if (res.headersSent) return
  res.statusCode = 503
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify({ error: { code, message } }))
}

/** Keeps the Fastify app and Neon pool warm between requests in a Vercel instance. */
export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith('pglite:')) {
    respondUnavailable(res, 'DATABASE_NOT_CONFIGURED', 'Задайте в Vercel DATABASE_URL PostgreSQL с подключением к Neon.')
    return
  }

  try {
    appPromise ??= createApi()
    const app = await appPromise
    app.server.emit('request', req, res)
  } catch (error) {
    // Do not print connection errors: some database drivers include connection details.
    console.error('API startup failed:', error instanceof Error ? error.name : 'UnknownError')
    appPromise = undefined
    respondUnavailable(res, 'API_UNAVAILABLE', 'Сервер API временно недоступен.')
  }
}
