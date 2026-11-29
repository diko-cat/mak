import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../http/auth-context.js'
import { notFound } from '../http/errors.js'
import { listCallRequests, updateCallRequestStatus, type CallRequestStatus } from '../models/call-requests.js'
import { idParams, type IdParams, type RouteDeps } from './common.js'

/** Администратор: заявки на звонок. Создание заявки — публичный маршрут. */
export async function callRequestRoutes(app: FastifyInstance, { db }: RouteDeps): Promise<void> {
  app.get('/call-requests', async (request) => {
    requirePermission(request, 'calls:manage')
    return listCallRequests(db)
  })

  app.patch<{ Params: IdParams; Body: { status: CallRequestStatus } }>('/call-requests/:id', {
    schema: {
      params: idParams,
      body: {
        type: 'object',
        required: ['status'],
        additionalProperties: false,
        properties: { status: { type: 'string', enum: ['new', 'contacted'] } },
      },
    },
  }, async (request) => {
    requirePermission(request, 'calls:manage')
    const updated = await updateCallRequestStatus(db, request.params.id, request.body.status)
    if (!updated) throw notFound('CALL_REQUEST_NOT_FOUND', 'Заявка не найдена.')
    return updated
  })
}
