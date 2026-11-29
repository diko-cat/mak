import type { Queryable } from '../db/client.js'
import { compact, Conditions } from './sql.js'

export interface Patient {
  id: string
  name: string
  email: string
  phone: string
  birthDate: string
  cardNumber?: string
}

/** Чьих пациентов показывать: всех, одного (сам пациент) или тех, кто записывался к врачу. */
export type PatientScope = { kind: 'all' } | { kind: 'self'; patientId: string } | { kind: 'doctor'; doctorId: string }

export async function listPatients(q: Queryable, scope: PatientScope, id?: string): Promise<Patient[]> {
  const c = new Conditions()
  if (scope.kind === 'self') c.add(`p.id = ${c.param(scope.patientId)}`)
  if (scope.kind === 'doctor') c.add(`p.id IN (SELECT patient_id FROM appointments WHERE doctor_id = ${c.param(scope.doctorId)})`)
  if (id) c.add(`p.id = ${c.param(id)}`)
  const rows = await q.query<{ id: string; name: string; email: string; phone: string; birth_date: string | null; card_number: string | null }>(
    `SELECT p.id, p.name, p.email, p.phone, to_char(p.birth_date, 'YYYY-MM-DD') AS birth_date, p.card_number
       FROM patients p ${c.where} ORDER BY p.name`,
    c.params,
  )
  return rows.map((row) => compact({
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    birthDate: row.birth_date ?? '',
    cardNumber: row.card_number ?? undefined,
  }))
}
