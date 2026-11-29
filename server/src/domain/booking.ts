import type { Queryable } from '../db/client.js'
import { hasPermission, roleLabels, type Permission, type Role, type StaffRole } from '../auth/permissions.js'
import { fitsWorkingHours, intervalFor, SLOT_STEP_MINUTES } from './schedule.js'
import { addDays, isDateKey, todayKey, toMinutes, zonedParts, zonedToUtc } from './time.js'
import { getDoctor, type Doctor } from '../models/doctors.js'
import { getService } from '../models/services.js'
import {
  ACTIVE_STATUSES, APPOINTMENT_COLUMNS, getAppointment, toAppointment,
  type Appointment, type AppointmentRow, type AppointmentStatus,
} from '../models/appointments.js'
import { toConclusion, type ConclusionRow, type MedicalConclusion } from '../models/conclusions.js'
import { badRequest, conflict, forbidden, notFound } from '../http/errors.js'
import type { SessionUser } from '../http/auth-context.js'

export interface DaySlot { startsAt: string; available: boolean; reason?: 'past' | 'busy' }
export interface AppointmentSnapshot { status: AppointmentStatus; startsAt: string; doctorId: string }
export interface AppointmentEvent {
  id: string
  appointmentId: string
  type: 'created' | 'confirmed' | 'patient-arrived' | 'rescheduled' | 'cancelled' | 'no-show' | 'completed'
  actorRole: Role
  actorUserId: string
  at: string
  reason?: string
  previous?: AppointmentSnapshot
  next?: AppointmentSnapshot
}
export interface DoctorPresence { doctorId: string; date: string; arrivedAt: string }
export interface PresenceEvent {
  id: string; doctorId: string; date: string; type: 'marked' | 'cleared'; actorRole: StaffRole; actorUserId: string; at: string; reason?: string
}

interface ConflictRow { id: string; patient_id: string; doctor_id: string; starts_at: Date; ends_at: Date }

const snapshotOf = (appointment: Appointment): AppointmentSnapshot => ({ status: appointment.status, startsAt: appointment.startsAt, doctorId: appointment.doctorId })
const activeStatus = (status: AppointmentStatus): boolean => ACTIVE_STATUSES.includes(status)

function requireActorPermission(actor: SessionUser, permission: Permission): void {
  if (!hasPermission(actor, permission)) throw forbidden(`Роль «${roleLabels[actor.role]}» не может выполнить это действие.`)
}

function requireAssigned(actor: SessionUser, appointment: Appointment, permission: Permission): void {
  requireActorPermission(actor, permission)
  if (actor.doctorId !== appointment.doctorId) throw forbidden('Можно изменять только свои приёмы.')
}

function parseStart(value: string): Date {
  const startsAt = new Date(value)
  if (!Number.isFinite(startsAt.getTime())) throw badRequest('Выберите корректную дату и время.', 'INVALID_APPOINTMENT_TIME')
  return startsAt
}

function validateDuration(durationMinutes: number): void {
  if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 240) {
    throw badRequest('Выберите корректную длительность приёма.', 'INVALID_APPOINTMENT_DURATION')
  }
}

async function conflictsAt(q: Queryable, doctorId: string, patientId: string | undefined, startsAt: Date, durationMinutes: number, ignoreAppointmentId?: string): Promise<ConflictRow[]> {
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000)
  return q.query<ConflictRow>(
    `SELECT id, patient_id, doctor_id, starts_at, ends_at FROM appointments
      WHERE status = ANY($1::text[])
        AND (doctor_id = $2 OR ($3::uuid IS NOT NULL AND patient_id = $3))
        AND starts_at < $4 AND ends_at > $5
        AND ($6::uuid IS NULL OR id <> $6)
      ORDER BY starts_at, id`,
    [ACTIVE_STATUSES, doctorId, patientId ?? null, endsAt, startsAt, ignoreAppointmentId ?? null],
  )
}

function patientConflictMessage(conflictRow: ConflictRow, timeZone: string): string {
  const date = new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit' }).format(new Date(conflictRow.starts_at))
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(conflictRow.starts_at))
  return `У вас уже есть запись на ${date} в ${time}. Выберите другое время`
}

async function doctorOr404(q: Queryable, id: string): Promise<Doctor> {
  const doctor = await getDoctor(q, id)
  if (!doctor) throw notFound('DOCTOR_NOT_FOUND', 'Выбранный врач не найден.')
  return doctor
}

export async function getDaySlots(
  q: Queryable,
  doctorId: string,
  date: string,
  durationMinutes: number,
  timeZone: string,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<DaySlot[]> {
  if (!isDateKey(date)) throw badRequest('Выберите корректную дату.', 'INVALID_APPOINTMENT_DATE')
  validateDuration(durationMinutes)
  const doctor = await doctorOr404(q, doctorId)
  const interval = intervalFor(doctor, date)
  if (!doctor.active || !interval) return []

  const dayStart = zonedToUtc(date, 0, timeZone)
  const dayEnd = zonedToUtc(addDays(date, 1), 0, timeZone)
  const occupied = await q.query<ConflictRow>(
    `SELECT id, patient_id, doctor_id, starts_at, ends_at FROM appointments
      WHERE status = ANY($1::text[])
        AND (doctor_id = $2 OR ($3::uuid IS NOT NULL AND patient_id = $3))
        AND starts_at < $4 AND ends_at > $5`,
    [ACTIVE_STATUSES, doctorId, patientId ?? null, dayEnd, dayStart],
  )
  const slots: DaySlot[] = []
  for (let minutes = toMinutes(interval.start); minutes + durationMinutes <= toMinutes(interval.end); minutes += SLOT_STEP_MINUTES) {
    const startsAt = zonedToUtc(date, minutes, timeZone)
    if (startsAt.getTime() <= Date.now()) {
      slots.push({ startsAt: startsAt.toISOString(), available: false, reason: 'past' })
      continue
    }
    const endsAt = startsAt.getTime() + durationMinutes * 60_000
    const busy = occupied.some((entry) => {
      if (entry.id === ignoreAppointmentId) return false
      const matchesDoctor = entry.doctor_id === doctorId
      const matchesPatient = Boolean(patientId && entry.patient_id === patientId)
      return (matchesDoctor || matchesPatient)
        && new Date(entry.starts_at).getTime() < endsAt
        && new Date(entry.ends_at).getTime() > startsAt.getTime()
    })
    slots.push(busy
      ? { startsAt: startsAt.toISOString(), available: false, reason: 'busy' }
      : { startsAt: startsAt.toISOString(), available: true })
  }
  return slots
}

export async function getCalendarAvailability(
  q: Queryable,
  doctorId: string,
  dates: string[],
  durationMinutes: number,
  timeZone: string,
  ignoreAppointmentId?: string,
  patientId?: string,
): Promise<Record<string, number>> {
  const availability: Record<string, number> = {}
  for (const date of dates) {
    const slots = await getDaySlots(q, doctorId, date, durationMinutes, timeZone, ignoreAppointmentId, patientId)
    availability[date] = slots.filter((slot) => slot.available).length
  }
  return availability
}

async function writeAppointmentEvent(
  q: Queryable,
  appointment: Appointment,
  type: AppointmentEvent['type'],
  actor: SessionUser,
  options: { reason?: string; previous?: AppointmentSnapshot } = {},
): Promise<void> {
  await q.query(
    `INSERT INTO appointment_events (appointment_id, type, actor_role, actor_user_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
    [appointment.id, type, actor.role, actor.id, options.reason?.trim() || null,
      options.previous ? JSON.stringify(options.previous) : null, JSON.stringify(snapshotOf(appointment))],
  )
}

export async function createAppointment(
  tx: Queryable,
  input: { patientId: string; doctorId: string; serviceId: string; startsAt: string; note?: string },
  actor: SessionUser,
  timeZone: string,
): Promise<Appointment> {
  requireActorPermission(actor, 'appointments:book')
  if (actor.patientId !== input.patientId) throw forbidden('Записаться можно только от своего имени.')
  const [patient] = await tx.query('SELECT id FROM patients WHERE id = $1', [input.patientId])
  if (!patient) throw notFound('PATIENT_NOT_FOUND', 'Пациент не найден.')
  const doctor = await doctorOr404(tx, input.doctorId)
  const service = await getService(tx, input.serviceId)
  if (!service) throw notFound('SERVICE_NOT_FOUND', 'Выбранная услуга не найдена.')
  if (!service.active) throw badRequest('Эта услуга снята с записи.', 'SERVICE_ARCHIVED')
  const note = input.note?.trim() ?? ''
  if (!note) throw badRequest('Укажите причину обращения.')
  if (!doctor.active) throw badRequest('Этот врач сейчас не принимает. Выберите другого специалиста.', 'DOCTOR_INACTIVE')
  if (service.specialty && service.specialty !== doctor.specialty) throw badRequest('Эту услугу оказывает врач другой специальности.', 'DOCTOR_SPECIALTY_MISMATCH')
  const startsAt = parseStart(input.startsAt)
  if (startsAt.getTime() <= Date.now()) throw badRequest('Нельзя записаться на прошедшее время.', 'PAST_APPOINTMENT')
  if (!fitsWorkingHours(doctor, startsAt, service.durationMinutes, timeZone)) throw badRequest('Врач не принимает в это время.', 'OUTSIDE_WORKING_HOURS')

  const conflicts = await conflictsAt(tx, doctor.id, input.patientId, startsAt, service.durationMinutes)
  const patientConflict = conflicts.find((row) => row.patient_id === input.patientId)
  if (patientConflict) throw conflict('PATIENT_APPOINTMENT_CONFLICT', patientConflictMessage(patientConflict, timeZone))
  if (conflicts.some((row) => row.doctor_id === doctor.id)) throw conflict('SLOT_TAKEN', 'Это время уже занято. Выберите другой слот.')

  const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000)
  const [row] = await tx.query<AppointmentRow>(
    `INSERT INTO appointments (patient_id, doctor_id, service_id, service_name, price, starts_at, ends_at, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${APPOINTMENT_COLUMNS}`,
    [input.patientId, doctor.id, service.id, service.name, service.price, startsAt, endsAt, note],
  )
  const appointment = toAppointment(row)
  await writeAppointmentEvent(tx, appointment, 'created', actor)
  return appointment
}

export async function updateAppointmentStatus(
  tx: Queryable,
  id: string,
  status: 'confirmed' | 'cancelled' | 'no-show',
  reason: string | undefined,
  actor: SessionUser,
): Promise<Appointment> {
  const appointment = await getAppointment(tx, id, { forUpdate: true })
  if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
  const trimmedReason = reason?.trim() ?? ''
  const previous = snapshotOf(appointment)
  let updated: Appointment | null = null

  if (status === 'confirmed') {
    requireActorPermission(actor, 'appointments:confirm')
    if (appointment.status !== 'requested') throw badRequest('Подтвердить можно только запись, ожидающую подтверждения.', 'INVALID_STATUS_TRANSITION')
    const [row] = await tx.query<AppointmentRow>(
      `UPDATE appointments SET status = 'confirmed', confirmed_at = now() WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
      [id],
    )
    updated = toAppointment(row)
  } else if (status === 'cancelled') {
    if (actor.role === 'patient') {
      requireActorPermission(actor, 'appointments:cancel-own')
      if (actor.patientId !== appointment.patientId) throw forbidden('Отменить можно только свою запись.')
    } else if (actor.role === 'doctor') {
      requireAssigned(actor, appointment, 'appointments:cancel-assigned')
    } else requireActorPermission(actor, 'appointments:cancel-any')
    if (!activeStatus(appointment.status)) throw badRequest('Эту запись уже нельзя отменить.', 'INVALID_STATUS_TRANSITION')
    if (!trimmedReason && actor.role !== 'patient') throw badRequest('Укажите причину отмены.')
    const [row] = await tx.query<AppointmentRow>(
      `UPDATE appointments SET status = 'cancelled', cancelled_by = $2, cancellation_reason = $3, cancelled_at = now()
        WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
      [id, actor.role, trimmedReason || null],
    )
    updated = toAppointment(row)
  } else {
    if (actor.role === 'doctor') requireAssigned(actor, appointment, 'appointments:mark-no-show-assigned')
    else requireActorPermission(actor, 'appointments:cancel-any')
    if (!activeStatus(appointment.status) || new Date(appointment.startsAt).getTime() > Date.now()) {
      throw badRequest('Отметить неявку можно только у прошедшего незакрытого приёма.', 'INVALID_STATUS_TRANSITION')
    }
    if (appointment.patientArrivedAt) throw badRequest('Пациент уже отмечен как пришедший — неявку поставить нельзя.', 'PATIENT_ALREADY_ARRIVED')
    if (!trimmedReason && actor.role === 'doctor') throw badRequest('Укажите причину неявки.')
    const [row] = await tx.query<AppointmentRow>(
      `UPDATE appointments SET status = 'no-show', no_show_marked_by = $2, no_show_reason = $3, no_show_marked_at = now()
        WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
      [id, actor.role as StaffRole, trimmedReason || null],
    )
    updated = toAppointment(row)
  }
  await writeAppointmentEvent(tx, updated, status, actor, { reason: trimmedReason, previous })
  return updated
}

export async function rescheduleAppointment(
  tx: Queryable,
  id: string,
  startsAtIso: string,
  newDoctorId: string | undefined,
  reason: string | undefined,
  actor: SessionUser,
  timeZone: string,
): Promise<Appointment> {
  const appointment = await getAppointment(tx, id, { forUpdate: true })
  if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
  if (actor.role === 'doctor') {
    requireAssigned(actor, appointment, 'appointments:reschedule-assigned')
    if (newDoctorId && newDoctorId !== appointment.doctorId) throw forbidden('Передать приём другому врачу может только администратор.')
  } else requireActorPermission(actor, 'appointments:reschedule')
  if (!activeStatus(appointment.status)) throw badRequest('Перенести можно только запланированный приём.', 'INVALID_STATUS_TRANSITION')
  const trimmedReason = reason?.trim() ?? ''
  if (!trimmedReason && actor.role === 'doctor') throw badRequest('Укажите причину переноса.')

  const doctor = await doctorOr404(tx, newDoctorId ?? appointment.doctorId)
  const service = await getService(tx, appointment.serviceId)
  if (!service) throw notFound('SERVICE_NOT_FOUND', 'Выбранная услуга не найдена.')
  if (!doctor.active) throw badRequest('Этот врач сейчас не принимает. Выберите другого специалиста.', 'DOCTOR_INACTIVE')
  if (service.specialty && service.specialty !== doctor.specialty) throw badRequest('Эту услугу оказывает врач другой специальности.', 'DOCTOR_SPECIALTY_MISMATCH')
  const startsAt = parseStart(startsAtIso)
  if (startsAt.getTime() <= Date.now()) throw badRequest('Нельзя перенести приём на прошедшее время.', 'PAST_APPOINTMENT')
  if (!fitsWorkingHours(doctor, startsAt, service.durationMinutes, timeZone)) throw badRequest('Врач не принимает в это время.', 'OUTSIDE_WORKING_HOURS')
  if (doctor.id === appointment.doctorId && startsAt.getTime() === new Date(appointment.startsAt).getTime()) {
    throw badRequest('Приём уже назначен на это время.', 'SAME_APPOINTMENT_TIME')
  }
  const conflicts = await conflictsAt(tx, doctor.id, appointment.patientId, startsAt, service.durationMinutes, appointment.id)
  const patientConflict = conflicts.find((row) => row.patient_id === appointment.patientId)
  if (patientConflict) throw conflict('PATIENT_APPOINTMENT_CONFLICT', patientConflictMessage(patientConflict, timeZone))
  if (conflicts.some((row) => row.doctor_id === doctor.id)) throw conflict('SLOT_TAKEN', 'Это время уже занято. Выберите другой слот.')

  const previous = snapshotOf(appointment)
  const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000)
  const [row] = await tx.query<AppointmentRow>(
    `UPDATE appointments
        SET doctor_id = $2, starts_at = $3, ends_at = $4,
            rescheduled_from = COALESCE(rescheduled_from, starts_at), rescheduled_by = $5,
            rescheduled_at = now(), reschedule_reason = $6,
            patient_arrived_at = NULL, patient_arrival_marked_by = NULL
      WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
    [id, doctor.id, startsAt, endsAt, actor.role as StaffRole, trimmedReason || null],
  )
  const updated = toAppointment(row)
  await writeAppointmentEvent(tx, updated, 'rescheduled', actor, { reason: trimmedReason, previous })
  return updated
}

export async function markPatientArrived(tx: Queryable, id: string, actor: SessionUser, timeZone: string): Promise<Appointment> {
  const appointment = await getAppointment(tx, id, { forUpdate: true })
  if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
  if (actor.role === 'doctor') requireAssigned(actor, appointment, 'appointments:mark-patient-arrived')
  else requireActorPermission(actor, 'appointments:mark-patient-arrived')
  if (appointment.patientArrivedAt) return appointment
  if (!activeStatus(appointment.status)) throw badRequest('Приход можно отметить только у запланированного приёма.', 'INVALID_STATUS_TRANSITION')
  if (todayKey(timeZone) !== zonedParts(new Date(appointment.startsAt), timeZone).dateKey) {
    throw badRequest('Приход пациента отмечают в день приёма.', 'NOT_APPOINTMENT_DAY')
  }
  const previous = snapshotOf(appointment)
  const [row] = await tx.query<AppointmentRow>(
    `UPDATE appointments SET patient_arrived_at = now(), patient_arrival_marked_by = $2
      WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
    [id, actor.role as StaffRole],
  )
  const updated = toAppointment(row)
  await writeAppointmentEvent(tx, updated, 'patient-arrived', actor, { previous })
  return updated
}

export async function completeAppointment(
  tx: Queryable,
  id: string,
  input: { diagnosis: string; recommendations: string },
  actor: SessionUser,
): Promise<{ appointment: Appointment; conclusion: MedicalConclusion }> {
  const appointment = await getAppointment(tx, id, { forUpdate: true })
  if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
  requireActorPermission(actor, 'appointments:complete')
  if (actor.doctorId !== appointment.doctorId) throw forbidden('Завершить можно только свой приём.')
  if (appointment.status === 'cancelled') throw badRequest('Нельзя завершить отменённый приём.', 'APPOINTMENT_CANCELLED')
  if (appointment.status === 'completed') throw badRequest('Этот приём уже завершён.', 'APPOINTMENT_COMPLETED')
  if (appointment.status !== 'confirmed') throw badRequest('Завершить можно только подтверждённый приём.', 'APPOINTMENT_NOT_CONFIRMED')
  if (new Date(appointment.startsAt).getTime() > Date.now()) throw badRequest('Заключение можно внести после начала приёма.', 'APPOINTMENT_NOT_STARTED')
  const diagnosis = input.diagnosis.trim()
  if (diagnosis.length < 10) throw badRequest('Заключение должно содержать минимум 10 символов.')

  const [conclusionRow] = await tx.query<ConclusionRow>(
    `INSERT INTO medical_conclusions (patient_id, doctor_id, appointment_id, diagnosis, recommendations)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, patient_id, doctor_id, appointment_id, created_at, diagnosis, recommendations`,
    [appointment.patientId, appointment.doctorId, appointment.id, diagnosis, input.recommendations.trim()],
  )
  const [appointmentRow] = await tx.query<AppointmentRow>(
    `UPDATE appointments SET status = 'completed' WHERE id = $1 RETURNING ${APPOINTMENT_COLUMNS}`,
    [id],
  )
  const updated = toAppointment(appointmentRow)
  await writeAppointmentEvent(tx, updated, 'completed', actor, { previous: snapshotOf(appointment) })
  return { appointment: updated, conclusion: toConclusion(conclusionRow) }
}

export async function createConclusion(
  tx: Queryable,
  input: { patientId: string; doctorId: string; appointmentId?: string; diagnosis: string; recommendations: string },
  actor: SessionUser,
): Promise<MedicalConclusion> {
  requireActorPermission(actor, 'appointments:complete')
  if (actor.doctorId !== input.doctorId) throw forbidden('Добавлять заключения можно только к своим приёмам.')
  const [patient] = await tx.query('SELECT id FROM patients WHERE id = $1', [input.patientId])
  if (!patient) throw notFound('PATIENT_NOT_FOUND', 'Пациент не найден.')
  const doctor = await doctorOr404(tx, input.doctorId)
  if (!input.diagnosis.trim()) throw badRequest('Укажите заключение врача.')
  if (input.appointmentId) {
    const [appointment] = await tx.query('SELECT id FROM appointments WHERE id = $1 AND patient_id = $2 AND doctor_id = $3',
      [input.appointmentId, input.patientId, doctor.id])
    if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись не найдена.')
  }
  const [row] = await tx.query<ConclusionRow>(
    `INSERT INTO medical_conclusions (patient_id, doctor_id, appointment_id, diagnosis, recommendations)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, patient_id, doctor_id, appointment_id, created_at, diagnosis, recommendations`,
    [input.patientId, input.doctorId, input.appointmentId ?? null, input.diagnosis.trim(), input.recommendations.trim()],
  )
  return toConclusion(row)
}

interface EventRow {
  id: string; appointment_id: string; type: AppointmentEvent['type']; actor_role: Role; actor_user_id: string | null
  at: Date; reason: string | null; previous: AppointmentSnapshot | null; next: AppointmentSnapshot | null
}

export async function listAppointmentEvents(q: Queryable, actor: SessionUser, appointmentId?: string): Promise<AppointmentEvent[]> {
  let scope: string
  let params: unknown[]
  if (actor.role === 'admin') {
    requireActorPermission(actor, 'appointments:view-all')
    scope = 'TRUE'
    params = []
  } else if (actor.role === 'doctor') {
    requireActorPermission(actor, 'appointments:view-own')
    scope = 'e.appointment_id IN (SELECT id FROM appointments WHERE doctor_id = $1)'
    params = [actor.doctorId ?? '00000000-0000-0000-0000-000000000000']
  } else {
    requireActorPermission(actor, 'appointments:view-own')
    scope = 'e.appointment_id IN (SELECT id FROM appointments WHERE patient_id = $1)'
    params = [actor.patientId ?? '00000000-0000-0000-0000-000000000000']
  }
  if (appointmentId) {
    params.push(appointmentId)
    scope += ` AND e.appointment_id = $${params.length}`
  }
  const rows = await q.query<EventRow>(
    `SELECT e.id, e.appointment_id, e.type, e.actor_role, e.actor_user_id, e.at, e.reason, e.previous, e.next
       FROM appointment_events e WHERE ${scope} ORDER BY e.at, e.id`, params,
  )
  return rows.map((row) => ({
    id: row.id, appointmentId: row.appointment_id, type: row.type, actorRole: row.actor_role,
    actorUserId: row.actor_user_id ?? '', at: new Date(row.at).toISOString(),
    ...(row.reason ? { reason: row.reason } : {}), ...(row.previous ? { previous: row.previous } : {}), ...(row.next ? { next: row.next } : {}),
  }))
}

export async function markDoctorArrival(tx: Queryable, actor: SessionUser, timeZone: string): Promise<DoctorPresence> {
  requireActorPermission(actor, 'attendance:check-in')
  const doctorId = actor.doctorId
  if (!doctorId || !(await getDoctor(tx, doctorId))) throw notFound('DOCTOR_NOT_FOUND', 'Профиль врача не найден.')
  const date = todayKey(timeZone)
  const [row] = await tx.query<{ doctor_id: string; date: string; arrived_at: Date }>(
    `INSERT INTO doctor_presence (doctor_id, date) VALUES ($1, $2)
     ON CONFLICT (doctor_id, date) DO NOTHING RETURNING doctor_id, to_char(date, 'YYYY-MM-DD') AS date, arrived_at`,
    [doctorId, date],
  )
  if (row) {
    await tx.query(`INSERT INTO presence_events (doctor_id, date, type, actor_role, actor_user_id) VALUES ($1, $2, 'marked', 'doctor', $3)`, [doctorId, date, actor.id])
    return { doctorId: row.doctor_id, date: row.date, arrivedAt: new Date(row.arrived_at).toISOString() }
  }
  const [existing] = await tx.query<{ doctor_id: string; date: string; arrived_at: Date }>(
    `SELECT doctor_id, to_char(date, 'YYYY-MM-DD') AS date, arrived_at FROM doctor_presence WHERE doctor_id = $1 AND date = $2`, [doctorId, date],
  )
  return { doctorId: existing.doctor_id, date: existing.date, arrivedAt: new Date(existing.arrived_at).toISOString() }
}

export async function clearDoctorArrival(
  tx: Queryable,
  actor: SessionUser,
  options: { doctorId?: string; reason?: string },
  timeZone: string,
): Promise<void> {
  let doctorId: string
  if (actor.role === 'doctor') {
    requireActorPermission(actor, 'attendance:check-in')
    if (options.doctorId && options.doctorId !== actor.doctorId) throw forbidden('Снять можно только свою отметку.')
    doctorId = actor.doctorId ?? ''
  } else {
    requireActorPermission(actor, 'attendance:manage')
    if (!options.doctorId) throw badRequest('Выберите врача.')
    if (!options.reason?.trim()) throw badRequest('Укажите причину снятия отметки.')
    doctorId = options.doctorId
  }
  const date = todayKey(timeZone)
  const [presence] = await tx.query('DELETE FROM doctor_presence WHERE doctor_id = $1 AND date = $2 RETURNING doctor_id', [doctorId, date])
  if (!presence) return
  await tx.query(
    `INSERT INTO presence_events (doctor_id, date, type, actor_role, actor_user_id, reason)
     VALUES ($1, $2, 'cleared', $3, $4, $5)`,
    [doctorId, date, actor.role, actor.id, options.reason?.trim() || null],
  )
}

export async function getMyArrival(q: Queryable, actor: SessionUser, date: string): Promise<DoctorPresence | null> {
  requireActorPermission(actor, 'attendance:check-in')
  if (!isDateKey(date)) throw badRequest('Выберите корректную дату.')
  const [row] = await q.query<{ doctor_id: string; date: string; arrived_at: Date }>(
    `SELECT doctor_id, to_char(date, 'YYYY-MM-DD') AS date, arrived_at FROM doctor_presence WHERE doctor_id = $1 AND date = $2`,
    [actor.doctorId ?? '00000000-0000-0000-0000-000000000000', date],
  )
  return row ? { doctorId: row.doctor_id, date: row.date, arrivedAt: new Date(row.arrived_at).toISOString() } : null
}

export async function getDoctorArrivals(q: Queryable, actor: SessionUser, date: string): Promise<DoctorPresence[]> {
  requireActorPermission(actor, 'attendance:view-all')
  if (!isDateKey(date)) throw badRequest('Выберите корректную дату.')
  const rows = await q.query<{ doctor_id: string; date: string; arrived_at: Date }>(
    `SELECT doctor_id, to_char(date, 'YYYY-MM-DD') AS date, arrived_at FROM doctor_presence WHERE date = $1 ORDER BY arrived_at, doctor_id`, [date],
  )
  return rows.map((row) => ({ doctorId: row.doctor_id, date: row.date, arrivedAt: new Date(row.arrived_at).toISOString() }))
}

export async function getPresenceEvents(q: Queryable, actor: SessionUser, date: string): Promise<PresenceEvent[]> {
  if (actor.role === 'doctor') requireActorPermission(actor, 'attendance:check-in')
  else requireActorPermission(actor, 'attendance:view-all')
  if (!isDateKey(date)) throw badRequest('Выберите корректную дату.')
  const doctorScope = actor.role === 'doctor' ? ' AND doctor_id = $2' : ''
  const params = actor.role === 'doctor' ? [date, actor.doctorId ?? '00000000-0000-0000-0000-000000000000'] : [date]
  const rows = await q.query<{ id: string; doctor_id: string; date: string; type: 'marked' | 'cleared'; actor_role: StaffRole; actor_user_id: string | null; at: Date; reason: string | null }>(
    `SELECT id, doctor_id, to_char(date, 'YYYY-MM-DD') AS date, type, actor_role, actor_user_id, at, reason
       FROM presence_events WHERE date = $1${doctorScope} ORDER BY at, id`, params,
  )
  return rows.map((row) => ({
    id: row.id, doctorId: row.doctor_id, date: row.date, type: row.type, actorRole: row.actor_role,
    actorUserId: row.actor_user_id ?? '', at: new Date(row.at).toISOString(), ...(row.reason ? { reason: row.reason } : {}),
  }))
}
