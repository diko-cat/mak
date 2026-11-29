import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))
await configureApp(app, { config, db })

// Vercel detects Fastify from this entrypoint and owns request handling. Start
// the listener as the platform's Fastify examples do; awaiting listen() here
// can hold function initialization open until Vercel kills it on timeout.
void app.listen({ port: config.port }).catch((error: unknown) => {
  app.log.error({ err: error }, 'Не удалось запустить Fastify listener')
})

export default app
