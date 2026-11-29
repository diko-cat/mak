import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))
await configureApp(app, { config, db })

// Vercel detects this as the Fastify function entrypoint. The local CLI lives
// in cli.ts so Vercel cannot accidentally select the standalone listener.
void app.listen({ port: config.port })

export default app
