import type { FastifyInstance } from 'fastify'
import { requireUser } from '../http/auth-context.js'
import { badRequest } from '../http/errors.js'
import {
  completeAppointment, createAppointment, createConclusion, getCalendarAvailability, getDaySlots,
  listAppointmentEvents, markPatientArrived, rescheduleAppointment, updateAppointmentStatus,
} from '../domain/booking.js'
import { idParams, isoDateTime, uuid, type IdParams, type RouteDeps } from './common.js'

const datePattern = '^\\d{4}-\\d{2}-\\d{2}$'
const slotProperties = {
  date: { type: 'string', pattern: datePattern },
  durationMinutes: { type: 'string', pattern: '^\\d{1,3}$' },
  ignoreAppointmentId: uuid,
  patientId: uuid,
} as const

function durationOf(value: string | undefined): number {
  return value === undefined ? 30 : Number(value)
}

interface SlotQuery { date: string; durationMinutes?: string; ignoreAppointmentId?: string; patientId?: string }
interface AvailabilityQuery extends Omit<SlotQuery, 'date'> { dates: string }
interface ReasonBody { reason?: string }
interface RescheduleBody { startsAt: string; doctorId?: string; reason?: string }
interface CompleteBody { diagnosis: string; recommendations: string }
interface ConclusionBody { patientId: string; doctorId: string; appointmentId?: string; diagnosis: string; recommendations: string }

/** Scheduling, booking and appointment workflow endpoints. */
export async function bookingRoutes(app: FastifyInstance, { db, config }: RouteDeps): Promise<void> {
  app.get<{ Params: IdParams; Querystring: SlotQuery }>('/doctors/:id/slots', {
    schema: { params: idParams, querystring: { type: 'object', required: ['date'], additionalProperties: false, properties: slotProperties } },
  }, async (request) => getDaySlots(
    db, request.params.id, request.query.date, durationOf(request.query.durationMinutes), config.clinicTimeZone,
    request.query.ignoreAppointmentId, request.query.patientId,
  ))

  app.get<{ Params: IdParams; Querystring: AvailabilityQuery }>('/doctors/:id/availability', {
    schema: { params: idParams, querystring: { type: 'object', required: ['dates'], additionalProperties: false, properties: {
      dates: { type: 'string', minLength: 10, maxLength: 340 },
      durationMinutes: slotProperties.durationMinutes,
      ignoreAppointmentId: uuid,
      patientId: uuid,
    } } },
  }, async (request) => {
    const dates = request.query.dates.split(',')
    if (dates.length > 31 || dates.some((date) => !date)) throw badRequest('Выберите корректные даты.', 'INVALID_APPOINTMENT_DATE')
    return getCalendarAvailability(
      db, request.params.id, dates, durationOf(request.query.durationMinutes), config.clinicTimeZone,
      request.query.ignoreAppointmentId, request.query.patientId,
    )
  })

  app.post<{ Body: { patientId: string; doctorId: string; serviceId: string; startsAt: string; note?: string } }>('/appointments', {
    schema: { body: { type: 'object', required: ['patientId', 'doctorId', 'serviceId', 'startsAt'], additionalProperties: false, properties: {
      patientId: uuid, doctorId: uuid, serviceId: uuid, startsAt: isoDateTime, note: { type: 'string', maxLength: 2000 },
    } } },
  }, async (request, reply) => {
    const actor = requireUser(request)
    const appointment = await db.transaction((tx) => createAppointment(tx, request.body, actor, config.clinicTimeZone))
    return reply.status(201).send(appointment)
  })

  app.post<{ Params: IdParams }>('/appointments/:id/confirm', { schema: { params: idParams } }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => updateAppointmentStatus(tx, request.params.id, 'confirmed', undefined, actor))
  })

  app.post<{ Params: IdParams; Body: ReasonBody }>('/appointments/:id/cancel', {
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string', maxLength: 1000 } } } },
  }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => updateAppointmentStatus(tx, request.params.id, 'cancelled', request.body.reason, actor))
  })

  app.post<{ Params: IdParams; Body: ReasonBody }>('/appointments/:id/no-show', {
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string', maxLength: 1000 } } } },
  }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => updateAppointmentStatus(tx, request.params.id, 'no-show', request.body.reason, actor))
  })

  app.post<{ Params: IdParams; Body: RescheduleBody }>('/appointments/:id/reschedule', {
    schema: { params: idParams, body: { type: 'object', required: ['startsAt'], additionalProperties: false, properties: {
      startsAt: isoDateTime, doctorId: uuid, reason: { type: 'string', maxLength: 1000 },
    } } },
  }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => rescheduleAppointment(
      tx, request.params.id, request.body.startsAt, request.body.doctorId, request.body.reason, actor, config.clinicTimeZone,
    ))
  })

  app.post<{ Params: IdParams }>('/appointments/:id/arrival', { schema: { params: idParams } }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => markPatientArrived(tx, request.params.id, actor, config.clinicTimeZone))
  })

  app.post<{ Params: IdParams; Body: CompleteBody }>('/appointments/:id/complete', {
    schema: { params: idParams, body: { type: 'object', required: ['diagnosis', 'recommendations'], additionalProperties: false, properties: {
      diagnosis: { type: 'string', maxLength: 5000 }, recommendations: { type: 'string', maxLength: 5000 },
    } } },
  }, async (request) => {
    const actor = requireUser(request)
    return db.transaction((tx) => completeAppointment(tx, request.params.id, request.body, actor))
  })

  app.post<{ Body: ConclusionBody }>('/conclusions', {
    schema: { body: { type: 'object', required: ['patientId', 'doctorId', 'diagnosis', 'recommendations'], additionalProperties: false, properties: {
      patientId: uuid, doctorId: uuid, appointmentId: uuid, diagnosis: { type: 'string', maxLength: 5000 }, recommendations: { type: 'string', maxLength: 5000 },
    } } },
  }, async (request, reply) => {
    const actor = requireUser(request)
    const conclusion = await db.transaction((tx) => createConclusion(tx, request.body, actor))
    return reply.status(201).send(conclusion)
  })

  app.get<{ Querystring: { appointmentId?: string } }>('/appointment-events', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { appointmentId: uuid } } },
  }, async (request) => listAppointmentEvents(db, requireUser(request), request.query.appointmentId))
}
