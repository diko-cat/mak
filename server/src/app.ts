import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))
await configureApp(app, { config, db })

// Vercel's Fastify runtime expects the entrypoint to start its HTTP server.
await app.listen({ host: config.host, port: config.port })

export default app
