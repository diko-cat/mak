import type { FastifyInstance } from 'fastify'
import { badRequest, notFound } from '../http/errors.js'
import { getClinic } from '../models/clinic.js'
import { getDoctor, listDoctors, type Doctor } from '../models/doctors.js'
import { insertCallRequest } from '../models/call-requests.js'
import { listServices } from '../models/services.js'
import { idParams, type IdParams, type RouteDeps } from './common.js'

/**
 * Причина отсутствия врача («Больничный» и т. п.) — сведения о сотруднике.
 * Кроме администратора, все видят только сам факт отсутствия.
 */
const forViewer = (doctor: Doctor, isAdmin: boolean): Doctor => isAdmin
  ? doctor
  : { ...doctor, absences: doctor.absences.map(({ from, to, reason }) => ({ from, to, reason: reason === 'Больничный' ? 'Другое' : reason })) }

/** Публичные данные: клиника, врачи, услуги, заявка на звонок. Без входа. */
export async function publicRoutes(app: FastifyInstance, { db }: RouteDeps): Promise<void> {
  app.get('/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1')
      return { status: 'ok' }
    } catch {
      return reply.status(503).send({ error: { code: 'DATABASE_UNAVAILABLE', message: 'База данных недоступна.' } })
    }
  })

  app.get('/clinic', async () => {
    const clinic = await getClinic(db)
    if (!clinic) throw notFound('CLINIC_NOT_CONFIGURED', 'Сведения о клинике ещё не заполнены.')
    return clinic
  })

  app.get('/doctors', async (request) => {
    const isAdmin = request.user?.role === 'admin'
    return (await listDoctors(db)).map((doctor) => forViewer(doctor, isAdmin))
  })

  app.get<{ Params: IdParams }>('/doctors/:id', { schema: { params: idParams } }, async (request) => {
    const doctor = await getDoctor(db, request.params.id)
    if (!doctor) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
    return forViewer(doctor, request.user?.role === 'admin')
  })

  app.get('/services', async () => listServices(db))

  app.post<{ Body: { name: string; phone: string; preferredTime?: string } }>('/call-requests', {
    // Публичная форма: ограничиваем частоту, чтобы её не заспамили.
    config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    schema: {
      body: {
        type: 'object',
        required: ['name', 'phone'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', maxLength: 100 },
          phone: { type: 'string', maxLength: 30 },
          preferredTime: { type: 'string', maxLength: 100 },
        },
      },
    },
  }, async (request, reply) => {
    const name = request.body.name.trim()
    const phone = request.body.phone.trim()
    if (name.length < 2) throw badRequest('Укажите, как к вам обращаться.')
    if (phone.replace(/\D/g, '').length < 10) throw badRequest('Проверьте номер телефона.')
    const created = await insertCallRequest(db, { name, phone, preferredTime: request.body.preferredTime?.trim() || undefined })
    return reply.status(201).send(created)
  })
}
