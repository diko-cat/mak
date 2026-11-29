import type { FastifyInstance } from 'fastify'
import { requirePermission } from '../http/auth-context.js'
import { badRequest, conflict, notFound } from '../http/errors.js'
import { defaultWorkingHours, fitsWorkingHours, parseSchedule, type DoctorSchedule } from '../domain/schedule.js'
import {
  deleteDoctorRow, doctorHasHistory, getDoctor, insertDoctor, replaceDoctorSchedule, scheduleOf, updateDoctorFields,
  type Doctor, type DoctorFields, type Profession,
} from '../models/doctors.js'
import { ACTIVE_STATUSES, listAppointments } from '../models/appointments.js'
import { idParams, nullIfBlank, type IdParams, type RouteDeps } from './common.js'

interface DoctorBody {
  name?: string
  specialty?: string
  profession?: Profession
  description?: string
  experienceYears?: number
  education?: string | null
  photoUrl?: string | null
  rating?: number
  accent?: string
  active?: boolean
  room?: string | null
}

const doctorProperties = {
  name: { type: 'string', maxLength: 120 },
  specialty: { type: 'string', maxLength: 80 },
  profession: { type: 'string', enum: ['physician', 'clinical-specialist'] },
  description: { type: 'string', maxLength: 2000 },
  experienceYears: { type: 'number' },
  education: { type: ['string', 'null'], maxLength: 1000 },
  photoUrl: { type: ['string', 'null'], maxLength: 500 },
  rating: { type: 'number', minimum: 0, maximum: 5 },
  accent: { type: 'string', pattern: '^[a-z-]{1,20}$' },
  active: { type: 'boolean' },
  room: { type: ['string', 'null'], maxLength: 20 },
} as const

const scheduleProperties = {
  workingHours: { type: 'object' },
  absences: { type: 'array', maxItems: 500 },
  scheduleOverrides: { type: 'object' },
} as const

/** Тексты ошибок — как в демо-API, экраны показывают их как есть. */
function toDoctorFields(input: DoctorBody, base?: Doctor): DoctorFields {
  const name = (input.name ?? base?.name ?? '').trim()
  const specialty = (input.specialty ?? base?.specialty ?? '').trim()
  const experienceYears = input.experienceYears ?? base?.experienceYears ?? Number.NaN
  if (name.length < 3) throw badRequest('Укажите имя и фамилию врача.')
  if (specialty.length < 3) throw badRequest('Укажите специальность.')
  if (!Number.isFinite(experienceYears) || experienceYears < 0 || experienceYears > 70) throw badRequest('Стаж — от 0 до 70 лет.')
  const photoUrl = input.photoUrl === undefined ? base?.photoUrl ?? null : nullIfBlank(input.photoUrl)
  if (photoUrl && !/^(https:\/\/|\/(?!\/))/.test(photoUrl)) throw badRequest('Фото — ссылка https:// или путь на сайте.')
  return {
    name,
    specialty,
    profession: input.profession ?? base?.profession ?? 'physician',
    description: (input.description ?? base?.description ?? '').trim(),
    experienceYears: Math.round(experienceYears),
    education: input.education === undefined ? base?.education ?? null : nullIfBlank(input.education),
    photoUrl,
    rating: Math.round((input.rating ?? base?.rating ?? 5) * 10) / 10,
    accent: input.accent ?? base?.accent ?? 'sage',
    active: input.active ?? base?.active ?? true,
    room: input.room === undefined ? base?.room ?? null : nullIfBlank(input.room),
  }
}

/** Будущие активные приёмы врача, которые не помещаются в график `schedule`. */
async function scheduleConflicts(deps: RouteDeps, doctorId: string, schedule: DoctorSchedule) {
  const upcoming = await listAppointments(deps.db, { doctorId, from: new Date() })
  return upcoming.filter((appointment) => ACTIVE_STATUSES.includes(appointment.status))
    .filter((appointment) => {
      const startsAt = new Date(appointment.startsAt)
      const duration = Math.round((new Date(appointment.endsAt).getTime() - startsAt.getTime()) / 60_000)
      return !fitsWorkingHours(schedule, startsAt, duration, deps.config.clinicTimeZone)
    })
}

/** Администратор: врачи и их график. Чтение врачей — в публичных маршрутах. */
export async function doctorRoutes(app: FastifyInstance, deps: RouteDeps): Promise<void> {
  const { db } = deps

  app.post<{ Body: DoctorBody }>('/doctors', {
    schema: { body: { type: 'object', additionalProperties: false, properties: doctorProperties } },
  }, async (request, reply) => {
    requirePermission(request, 'doctors:manage')
    const fields = toDoctorFields(request.body)
    const id = await db.transaction(async (tx) => {
      const created = await insertDoctor(tx, fields)
      await replaceDoctorSchedule(tx, created, { workingHours: defaultWorkingHours(), absences: [], scheduleOverrides: {} })
      return created
    })
    return reply.status(201).send(await getDoctor(db, id))
  })

  app.patch<{ Params: IdParams; Body: DoctorBody }>('/doctors/:id', {
    schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: doctorProperties } },
  }, async (request) => {
    requirePermission(request, 'doctors:manage')
    const current = await getDoctor(db, request.params.id)
    if (!current) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
    await updateDoctorFields(db, current.id, toDoctorFields(request.body, current))
    return getDoctor(db, current.id)
  })

  app.delete<{ Params: IdParams }>('/doctors/:id', { schema: { params: idParams } }, async (request) => {
    requirePermission(request, 'doctors:manage')
    return db.transaction(async (tx) => {
      const [locked] = await tx.query('SELECT id FROM doctors WHERE id = $1 FOR UPDATE', [request.params.id])
      if (!locked) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
      if (await doctorHasHistory(tx, request.params.id)) {
        throw conflict('DOCTOR_HAS_APPOINTMENTS', 'У врача есть записи в истории. Вместо удаления закройте ему запись (снимите «Принимает пациентов»).')
      }
      await deleteDoctorRow(tx, request.params.id)
      return { status: 'deleted' }
    })
  })

  app.put<{ Params: IdParams; Body: Record<string, unknown> }>('/doctors/:id/schedule', {
    schema: {
      params: idParams,
      body: { type: 'object', required: ['workingHours', 'absences'], additionalProperties: false, properties: scheduleProperties },
    },
  }, async (request) => {
    requirePermission(request, 'schedule:manage')
    const schedule = parseSchedule(request.body)
    await db.transaction(async (tx) => {
      const [locked] = await tx.query('SELECT id FROM doctors WHERE id = $1 FOR UPDATE', [request.params.id])
      if (!locked) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
      await replaceDoctorSchedule(tx, request.params.id, schedule)
    })
    return getDoctor(db, request.params.id)
  })

  /**
   * Приёмы, которые выпадут из графика. Пустое тело — текущий график врача;
   * иначе — предлагаемый (поля, которых нет в теле, берутся из текущего).
   */
  app.post<{ Params: IdParams; Body: Record<string, unknown> & { active?: boolean } }>('/doctors/:id/schedule-conflicts', {
    schema: {
      params: idParams,
      body: { type: 'object', additionalProperties: false, properties: { ...scheduleProperties, active: { type: 'boolean' } } },
    },
  }, async (request) => {
    requirePermission(request, 'schedule:manage')
    const doctor = await getDoctor(db, request.params.id)
    if (!doctor) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
    const current = scheduleOf(doctor)
    const body = request.body ?? {}
    const proposed = parseSchedule({
      workingHours: body.workingHours ?? current.workingHours,
      absences: body.absences ?? current.absences,
      scheduleOverrides: body.scheduleOverrides ?? current.scheduleOverrides,
    })
    return scheduleConflicts(deps, doctor.id, { ...proposed, active: body.active ?? current.active })
  })
}
