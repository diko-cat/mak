import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requirePermission, requireUser } from '../http/auth-context.js'
import { notFound } from '../http/errors.js'
import { APPOINTMENT_STATUSES, listAppointments, type AppointmentQuery, type AppointmentStatus } from '../models/appointments.js'
import { listPatients, type PatientScope } from '../models/patients.js'
import { idParams, isoDateTime, uuid, type IdParams, type RouteDeps } from './common.js'

/**
 * Кого из пациентов видит пользователь: администратор — всех, врач — тех, кто к нему записывался,
 * пациент — только себя.
 */
export function patientScope(request: FastifyRequest): PatientScope {
  const user = requireUser(request)
  if (user.role === 'admin') {
    requirePermission(request, 'patients:view-all')
    return { kind: 'all' }
  }
  if (user.role === 'doctor') {
    requirePermission(request, 'patients:view-own')
    return { kind: 'doctor', doctorId: user.doctorId ?? '00000000-0000-0000-0000-000000000000' }
  }
  return { kind: 'self', patientId: user.patientId ?? '00000000-0000-0000-0000-000000000000' }
}

/**
 * Фильтр записей с учётом прав: пациент и врач видят только свои,
 * даже если в запросе передан чужой id (как в демо-API).
 */
export function scopedAppointmentQuery(request: FastifyRequest, query: AppointmentQuery): AppointmentQuery {
  const user = requireUser(request)
  if (user.role === 'admin') {
    requirePermission(request, 'appointments:view-all')
    return query
  }
  requirePermission(request, 'appointments:view-own')
  if (user.role === 'doctor') return { ...query, doctorId: user.doctorId ?? '00000000-0000-0000-0000-000000000000' }
  return { ...query, patientId: user.patientId ?? '00000000-0000-0000-0000-000000000000' }
}

interface AppointmentListQuery {
  patientId?: string
  doctorId?: string
  status?: AppointmentStatus
  from?: string
  to?: string
}

/** Пациенты и чтение записей. Создание и смена статуса записей — модуль правил записи (см. docs/backend.md). */
export async function patientRoutes(app: FastifyInstance, { db }: RouteDeps): Promise<void> {
  app.get('/patients', async (request) => listPatients(db, patientScope(request)))

  app.get<{ Params: IdParams }>('/patients/:id', { schema: { params: idParams } }, async (request) => {
    const [patient] = await listPatients(db, patientScope(request), request.params.id)
    if (!patient) throw notFound('PATIENT_NOT_FOUND', 'Пациент не найден.')
    return patient
  })

  app.get<{ Querystring: AppointmentListQuery }>('/appointments', {
    schema: {
      querystring: {
        type: 'object',
        additionalProperties: false,
        properties: {
          patientId: uuid,
          doctorId: uuid,
          status: { type: 'string', enum: APPOINTMENT_STATUSES },
          from: isoDateTime,
          to: isoDateTime,
        },
      },
    },
  }, async (request) => {
    const { from, to, ...rest } = request.query
    return listAppointments(db, scopedAppointmentQuery(request, {
      ...rest,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    }))
  })

  app.get<{ Params: IdParams }>('/appointments/:id', { schema: { params: idParams } }, async (request) => {
    // Чужая запись неотличима от несуществующей: не раскрываем, что такой id есть.
    const [appointment] = await listAppointments(db, scopedAppointmentQuery(request, { id: request.params.id }))
    if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
    return appointment
  })
}
