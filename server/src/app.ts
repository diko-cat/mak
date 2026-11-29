import Fastify from 'fastify'
import { configureApp, fastifyOptions } from './application.js'
import { loadConfig } from './config.js'
import { createDb } from './db/client.js'

const config = loadConfig()
const db = await createDb(config.databaseUrl)
const app = Fastify(fastifyOptions(config))
await configureApp(app, { config, db })

// Vercel's API function dispatches requests through Fastify.inject(), so this
// module must only configure the app and must not bind a network listener.
export default app
