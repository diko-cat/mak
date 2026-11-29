import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../http/auth-context.js'
import { badRequest, notFound } from '../http/errors.js'
import { deleteOrArchiveService, getService, insertService, updateServiceRow, type Service, type ServiceFields } from '../models/services.js'
import { idParams, nullIfBlank, type IdParams, type RouteDeps } from './common.js'

type ServiceBody = Partial<Omit<Service, 'id' | 'specialty'>> & { specialty?: string | null }

const serviceProperties = {
  name: { type: 'string', maxLength: 200 },
  category: { type: 'string', maxLength: 100 },
  description: { type: 'string', maxLength: 2000 },
  price: { type: 'number' },
  durationMinutes: { type: 'number' },
  specialty: { type: ['string', 'null'], maxLength: 80 },
  active: { type: 'boolean' },
} as const

function toServiceFields(input: ServiceBody, base?: Service): ServiceFields {
  const name = (input.name ?? base?.name ?? '').trim()
  const category = (input.category ?? base?.category ?? '').trim()
  const price = input.price ?? base?.price ?? Number.NaN
  const durationMinutes = input.durationMinutes ?? base?.durationMinutes ?? Number.NaN
  if (name.length < 3) throw badRequest('Укажите название услуги.')
  if (!category) throw badRequest('Укажите категорию.')
  if (!Number.isFinite(price)) throw badRequest('Укажите цену.')
  if (price < 0) throw badRequest('Цена не может быть отрицательной.')
  if (!Number.isInteger(price) || price > 100_000_000) throw badRequest('Цена — целое число тенге.')
  if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 240) throw badRequest('Длительность — от 5 до 240 минут.')
  return {
    name,
    category,
    description: (input.description ?? base?.description ?? '').trim(),
    price,
    durationMinutes,
    specialty: input.specialty === undefined ? base?.specialty ?? null : nullIfBlank(input.specialty),
    active: input.active ?? base?.active ?? true,
  }
}

/** Администратор: услуги и цены. Чтение — в публичных маршрутах. */
export async function serviceRoutes(app: FastifyInstance, { db }: RouteDeps): Promise<void> {
  app.post<{ Body: ServiceBody }>('/services', {
    schema: { body: { type: 'object', additionalProperties: false, properties: serviceProperties } },
  }, async (request, reply) => {
    requirePermission(request, 'services:manage')
    return reply.status(201).send(await insertService(db, toServiceFields(request.body)))
  })

  app.patch<{ Params: IdParams; Body: ServiceBody }>('/services/:id', {
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: serviceProperties } },
  }, async (request) => {
    requirePermission(request, 'services:manage')
    const current = await getService(db, request.params.id)
    if (!current) throw notFound('SERVICE_NOT_FOUND', 'Услуга не найдена.')
    return updateServiceRow(db, current.id, toServiceFields(request.body, current))
  })

  /** Услугу из истории записей не удаляем, а переносим в архив (`active: false`). */
  app.delete<{ Params: IdParams }>('/services/:id', { schema: { params: idParams } }, async (request) => {
    requirePermission(request, 'services:manage')
    return db.transaction(async (tx) => {
      const [locked] = await tx.query('SELECT id FROM services WHERE id = $1 FOR UPDATE', [request.params.id])
      if (!locked) throw notFound('SERVICE_NOT_FOUND', 'Услуга не найдена.')
      return { status: await deleteOrArchiveService(tx, request.params.id) }
    })
  })
}
