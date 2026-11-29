import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import type { Config } from './config.js'
import type { Db } from './db/client.js'
import { registerSessionContext } from './http/auth-context.js'
import { registerErrorHandling } from './http/errors.js'
import { callRequestRoutes } from './routes/call-requests.js'
import type { RouteDeps } from './routes/common.js'
import { doctorRoutes } from './routes/doctors.js'
import { medicalRoutes } from './routes/medical.js'
import { patientRoutes } from './routes/patients.js'
import { publicRoutes } from './routes/public.js'
import { serviceRoutes } from './routes/services.js'

/** Дополнительные маршруты под `/api` (например, модуль авторизации и правил записи). */
export type RoutePlugin = (app: FastifyInstance, deps: RouteDeps) => Promise<void>

export interface BuildAppOptions {
  config: Config
  db: Db
  extraRoutes?: RoutePlugin[]
}

export async function buildApp({ config, db, extraRoutes = [] }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : {
      level: config.logLevel,
      // Не пишем в лог cookie, токены и заголовки авторизации. Тела запросов Fastify не логирует.
      redact: { paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'], censor: '[скрыто]' },
    },
    trustProxy: config.trustProxy,
    bodyLimit: 100 * 1024,
  })

  // Принимаем только JSON: text/plain позволял бы «простые» кросс-доменные POST без preflight.
  app.removeContentTypeParser('text/plain')

  // Пустое тело с Content-Type: application/json (выход, отметка прихода, DELETE) — это «тела нет»,
  // а не ошибка. Непустое тело разбирает стандартный парсер Fastify с защитой от __proto__.
  const defaultJsonParser = app.getDefaultJsonParser('error', 'error')
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const text = String(body)
    if (text.trim() === '') {
      done(null, undefined)
      return
    }
    defaultJsonParser(request, text, done)
  })

  await app.register(cookie)
  await app.register(rateLimit, { global: false })
  registerErrorHandling(app)
  registerSessionContext(app, db, config.sessionCookieName)

  app.addHook('onSend', async (_request, reply, payload) => {
    // Ответы API могут содержать медицинские данные: не кешировать ни в браузере, ни в прокси.
    void reply.header('Cache-Control', 'no-store')
    void reply.header('X-Content-Type-Options', 'nosniff')
    return payload
  })

  const deps: RouteDeps = { db, config }
  await app.register(async (api) => {
    for (const routes of [publicRoutes, doctorRoutes, serviceRoutes, patientRoutes, medicalRoutes, callRequestRoutes, ...extraRoutes]) {
      await routes(api, deps)
    }
  }, { prefix: '/api' })

  return app
}
