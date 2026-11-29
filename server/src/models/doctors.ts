import type { Queryable } from '../db/client.js'
import type { DoctorAbsence, DoctorSchedule, ScheduleOverrides, WorkingHours } from '../domain/schedule.js'
import { WEEK_ORDER } from '../domain/schedule.js'
import { compact } from './sql.js'

export type Profession = 'physician' | 'clinical-specialist'

/** Совпадает с `Doctor` во фронтенде; график всегда заполнен полностью. */
export interface Doctor {
  id: string
  name: string
  specialty: string
  profession: Profession
  description: string
  experienceYears: number
  education?: string
  photoUrl?: string
  rating: number
  initials: string
  accent: string
  active: boolean
  room?: string
  workingHours: WorkingHours
  absences: DoctorAbsence[]
  scheduleOverrides: ScheduleOverrides
}

export interface DoctorFields {
  name: string
  specialty: string
  profession: Profession
  description: string
  experienceYears: number
  education: string | null
  photoUrl: string | null
  rating: number
  accent: string
  active: boolean
  room: string | null
}

interface DoctorRow {
  id: string
  name: string
  specialty: string
  profession: Profession
  description: string
  experience_years: number
  education: string | null
  photo_url: string | null
  rating: number
  initials: string
  accent: string
  active: boolean
  room: string | null
}

export const initialsOf = (name: string): string =>
  name.trim().split(/\s+/).map((part) => part[0] ?? '').join('').slice(0, 2).toUpperCase()

export async function listDoctors(q: Queryable, ids?: string[]): Promise<Doctor[]> {
  const filter = ids ? 'WHERE id = ANY($1::uuid[])' : ''
  const rows = await q.query<DoctorRow>(
    `SELECT id, name, specialty, profession, description, experience_years, education, photo_url,
            rating, initials, accent, active, room
       FROM doctors ${filter}
      ORDER BY created_at, name`,
    ids ? [ids] : [],
  )
  if (!rows.length) return []
  const doctorIds = rows.map((row) => row.id)
  const [hours, absences, overrides] = await Promise.all([
    q.query<{ doctor_id: string; weekday: number; start: string; end: string }>(
      `SELECT doctor_id, weekday, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end"
         FROM doctor_working_hours WHERE doctor_id = ANY($1::uuid[])`,
      [doctorIds],
    ),
    q.query<{ doctor_id: string; from: string; to: string; reason: DoctorAbsence['reason'] }>(
      `SELECT doctor_id, to_char(from_date, 'YYYY-MM-DD') AS "from", to_char(to_date, 'YYYY-MM-DD') AS "to", reason
         FROM doctor_absences WHERE doctor_id = ANY($1::uuid[]) ORDER BY from_date`,
      [doctorIds],
    ),
    q.query<{ doctor_id: string; date: string; start: string | null; end: string | null }>(
      `SELECT doctor_id, to_char(date, 'YYYY-MM-DD') AS date,
              to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end"
         FROM doctor_schedule_overrides WHERE doctor_id = ANY($1::uuid[]) ORDER BY date`,
      [doctorIds],
    ),
  ])
  return rows.map((row) => {
    const workingHours = Object.fromEntries(WEEK_ORDER.map((day) => [day, null])) as WorkingHours
    for (const entry of hours) if (entry.doctor_id === row.id) workingHours[entry.weekday] = { start: entry.start, end: entry.end }
    const scheduleOverrides: ScheduleOverrides = {}
    for (const entry of overrides) {
      if (entry.doctor_id === row.id) scheduleOverrides[entry.date] = entry.start && entry.end ? { start: entry.start, end: entry.end } : null
    }
    return {
      ...compact({
        id: row.id,
        name: row.name,
        specialty: row.specialty,
        profession: row.profession,
        description: row.description,
        experienceYears: row.experience_years,
        education: row.education,
        photoUrl: row.photo_url,
        rating: row.rating,
        initials: row.initials,
        accent: row.accent,
        active: row.active,
        room: row.room,
      }),
      workingHours,
      absences: absences.filter((entry) => entry.doctor_id === row.id).map(({ from, to, reason }) => ({ from, to, reason })),
      scheduleOverrides,
    } as Doctor
  })
}

export async function getDoctor(q: Queryable, id: string): Promise<Doctor | null> {
  const [doctor] = await listDoctors(q, [id])
  return doctor ?? null
}

export const scheduleOf = (doctor: Doctor): DoctorSchedule => ({
  active: doctor.active,
  workingHours: doctor.workingHours,
  absences: doctor.absences,
  scheduleOverrides: doctor.scheduleOverrides,
})

export async function insertDoctor(q: Queryable, fields: DoctorFields): Promise<string> {
  const [row] = await q.query<{ id: string }>(
    `INSERT INTO doctors (name, specialty, profession, description, experience_years, education, photo_url, rating, initials, accent, active, room)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [fields.name, fields.specialty, fields.profession, fields.description, fields.experienceYears, fields.education,
      fields.photoUrl, fields.rating, initialsOf(fields.name), fields.accent, fields.active, fields.room],
  )
  return row.id
}

export async function updateDoctorFields(q: Queryable, id: string, fields: DoctorFields): Promise<void> {
  await q.query(
    `UPDATE doctors SET name = $2, specialty = $3, profession = $4, description = $5, experience_years = $6,
            education = $7, photo_url = $8, rating = $9, initials = $10, accent = $11, active = $12, room = $13
      WHERE id = $1`,
    [id, fields.name, fields.specialty, fields.profession, fields.description, fields.experienceYears, fields.education,
      fields.photoUrl, fields.rating, initialsOf(fields.name), fields.accent, fields.active, fields.room],
  )
}

/** Полностью заменяет график врача. Вызывать внутри транзакции. */
export async function replaceDoctorSchedule(q: Queryable, id: string, schedule: Omit<DoctorSchedule, 'active'>): Promise<void> {
  await q.query('DELETE FROM doctor_working_hours WHERE doctor_id = $1', [id])
  await q.query('DELETE FROM doctor_absences WHERE doctor_id = $1', [id])
  await q.query('DELETE FROM doctor_schedule_overrides WHERE doctor_id = $1', [id])
  for (const [weekday, interval] of Object.entries(schedule.workingHours)) {
    if (!interval) continue
    await q.query('INSERT INTO doctor_working_hours (doctor_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)',
      [id, Number(weekday), interval.start, interval.end])
  }
  for (const absence of schedule.absences) {
    await q.query('INSERT INTO doctor_absences (doctor_id, from_date, to_date, reason) VALUES ($1, $2, $3, $4)',
      [id, absence.from, absence.to, absence.reason])
  }
  for (const [date, interval] of Object.entries(schedule.scheduleOverrides)) {
    await q.query('INSERT INTO doctor_schedule_overrides (doctor_id, date, start_time, end_time) VALUES ($1, $2, $3, $4)',
      [id, date, interval?.start ?? null, interval?.end ?? null])
  }
}

export async function doctorHasHistory(q: Queryable, id: string): Promise<boolean> {
  const [row] = await q.query<{ used: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM appointments WHERE doctor_id = $1)
         OR EXISTS (SELECT 1 FROM medical_conclusions WHERE doctor_id = $1)
         OR EXISTS (SELECT 1 FROM lab_tests WHERE doctor_id = $1) AS used`,
    [id],
  )
  return row.used
}

/** Удаляет врача; его учётная запись и график удаляются каскадом. */
export async function deleteDoctorRow(q: Queryable, id: string): Promise<boolean> {
  const rows = await q.query('DELETE FROM doctors WHERE id = $1 RETURNING id', [id])
  return rows.length > 0
}
