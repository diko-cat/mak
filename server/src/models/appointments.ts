import type { Queryable } from '../db/client.js'
import type { Role, StaffRole } from '../auth/permissions.js'
import { compact, Conditions, iso } from './sql.js'

export type AppointmentStatus = 'requested' | 'confirmed' | 'completed' | 'cancelled' | 'no-show'
export const APPOINTMENT_STATUSES: readonly AppointmentStatus[] = ['requested', 'confirmed', 'completed', 'cancelled', 'no-show']
/** Статусы, которые занимают время врача и пациента (см. EXCLUDE-ограничения в схеме). */
export const ACTIVE_STATUSES: readonly AppointmentStatus[] = ['requested', 'confirmed']

/** Совпадает с `Appointment` во фронтенде; `endsAt` — дополнительное поле сервера. */
export interface Appointment {
  id: string
  patientId: string
  doctorId: string
  serviceId: string
  serviceName: string
  price: number
  startsAt: string
  endsAt: string
  status: AppointmentStatus
  confirmedAt?: string
  note?: string
  ticketNumber: string
  cancelledBy?: Role
  cancellationReason?: string
  cancelledAt?: string
  rescheduledFrom?: string
  rescheduledBy?: StaffRole
  rescheduledAt?: string
  rescheduleReason?: string
  noShowMarkedBy?: StaffRole
  noShowReason?: string
  noShowMarkedAt?: string
  patientArrivedAt?: string
  patientArrivalMarkedBy?: StaffRole
}

export interface AppointmentRow {
  id: string
  patient_id: string
  doctor_id: string
  service_id: string
  service_name: string
  price: number
  starts_at: Date
  ends_at: Date
  status: AppointmentStatus
  confirmed_at: Date | null
  note: string
  ticket_number: string
  cancelled_by: Role | null
  cancellation_reason: string | null
  cancelled_at: Date | null
  rescheduled_from: Date | null
  rescheduled_by: StaffRole | null
  rescheduled_at: Date | null
  reschedule_reason: string | null
  no_show_marked_by: StaffRole | null
  no_show_reason: string | null
  no_show_marked_at: Date | null
  patient_arrived_at: Date | null
  patient_arrival_marked_by: StaffRole | null
}

/** Колонки для SELECT/RETURNING; использовать вместе с `toAppointment`. */
export const APPOINTMENT_COLUMNS = `id, patient_id, doctor_id, service_id, service_name, price, starts_at, ends_at, status,
  confirmed_at, note, ticket_number, cancelled_by, cancellation_reason, cancelled_at, rescheduled_from, rescheduled_by,
  rescheduled_at, reschedule_reason, no_show_marked_by, no_show_reason, no_show_marked_at, patient_arrived_at,
  patient_arrival_marked_by`

export const toAppointment = (row: AppointmentRow): Appointment => compact({
  id: row.id,
  patientId: row.patient_id,
  doctorId: row.doctor_id,
  serviceId: row.service_id,
  serviceName: row.service_name,
  price: row.price,
  startsAt: iso(row.starts_at)!,
  endsAt: iso(row.ends_at)!,
  status: row.status,
  confirmedAt: iso(row.confirmed_at),
  note: row.note || undefined,
  ticketNumber: row.ticket_number,
  cancelledBy: row.cancelled_by ?? undefined,
  cancellationReason: row.cancellation_reason ?? undefined,
  cancelledAt: iso(row.cancelled_at),
  rescheduledFrom: iso(row.rescheduled_from),
  rescheduledBy: row.rescheduled_by ?? undefined,
  rescheduledAt: iso(row.rescheduled_at),
  rescheduleReason: row.reschedule_reason ?? undefined,
  noShowMarkedBy: row.no_show_marked_by ?? undefined,
  noShowReason: row.no_show_reason ?? undefined,
  noShowMarkedAt: iso(row.no_show_marked_at),
  patientArrivedAt: iso(row.patient_arrived_at),
  patientArrivalMarkedBy: row.patient_arrival_marked_by ?? undefined,
})

export interface AppointmentQuery {
  id?: string
  patientId?: string
  doctorId?: string
  status?: AppointmentStatus
  /** Только записи с началом в [from; to). */
  from?: Date
  to?: Date
}

export async function listAppointments(q: Queryable, query: AppointmentQuery): Promise<Appointment[]> {
  const c = new Conditions()
  if (query.id) c.add(`id = ${c.param(query.id)}`)
  if (query.patientId) c.add(`patient_id = ${c.param(query.patientId)}`)
  if (query.doctorId) c.add(`doctor_id = ${c.param(query.doctorId)}`)
  if (query.status) c.add(`status = ${c.param(query.status)}`)
  if (query.from) c.add(`starts_at >= ${c.param(query.from)}`)
  if (query.to) c.add(`starts_at < ${c.param(query.to)}`)
  const rows = await q.query<AppointmentRow>(`SELECT ${APPOINTMENT_COLUMNS} FROM appointments ${c.where} ORDER BY starts_at, id`, c.params)
  return rows.map(toAppointment)
}

/**
 * Запись по id. `forUpdate` блокирует строку до конца транзакции —
 * для операций, которые меняют запись (подтверждение, отмена, перенос).
 */
export async function getAppointment(q: Queryable, id: string, options: { forUpdate?: boolean } = {}): Promise<Appointment | null> {
  const [row] = await q.query<AppointmentRow>(
    `SELECT ${APPOINTMENT_COLUMNS} FROM appointments WHERE id = $1${options.forUpdate ? ' FOR UPDATE' : ''}`,
    [id],
  )
  return row ? toAppointment(row) : null
}
