import type { FastifyInstance } from 'fastify'
import { requireUser } from '../http/auth-context.js'
import { todayKey } from '../domain/time.js'
import { clearDoctorArrival, getDoctorArrivals, getMyArrival, getPresenceEvents, markDoctorArrival } from '../domain/booking.js'
import { uuid, type RouteDeps } from './common.js'

interface DateQuery { date?: string }
interface ClearBody { doctorId?: string; reason?: string }
const dateQuerySchema = {
  type: 'object', additionalProperties: false,
  properties: { date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } },
} as const

/** Doctor workday presence and its audit history. */
export async function presenceRoutes(app: FastifyInstance, { db, config }: RouteDeps): Promise<void> {
  app.post('/presence/me', async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => markDoctorArrival(tx, actor, config.clinicTimeZone))
  })

  app.get<{ Querystring: DateQuery }>('/presence/me', { schema: { querystring: dateQuerySchema } }, async (request) => {
    return getMyArrival(db, requireUser(request), request.query.date ?? todayKey(config.clinicTimeZone))
  })

  app.post<{ Body: ClearBody }>('/presence/clear', {
    schema: { body: { type: 'object', additionalProperties: false, properties: { doctorId: uuid, reason: { type: 'string', maxLength: 1000 } } } },
  }, async (request, reply) => {
    const actor = requireUser(request)
    await db.transaction((tx) => clearDoctorArrival(tx, actor, request.body, config.clinicTimeZone))
    return reply.status(204).send()
  })

  app.get<{ Querystring: DateQuery }>('/presence', { schema: { querystring: dateQuerySchema } }, async (request) => {
    return getDoctorArrivals(db, requireUser(request), request.query.date ?? todayKey(config.clinicTimeZone))
  })

  app.get<{ Querystring: DateQuery }>('/presence/events', { schema: { querystring: dateQuerySchema } }, async (request) => {
    return getPresenceEvents(db, requireUser(request), request.query.date ?? todayKey(config.clinicTimeZone))
  })
}
