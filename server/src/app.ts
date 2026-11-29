import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))
await configureApp(app, { config, db })

// Vercel's Node backend runtime invokes the exported app for each request.
// Keep listen() in index.ts for the standalone server, not this function entrypoint.
export default app
