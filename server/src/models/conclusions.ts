import type { Queryable } from '../db/client.js'
import { compact, Conditions, iso } from './sql.js'

export interface MedicalConclusion {
  id: string
  patientId: string
  doctorId: string
  appointmentId?: string
  createdAt: string
  diagnosis: string
  recommendations: string
}

export interface ConclusionRow {
  id: string
  patient_id: string
  doctor_id: string
  appointment_id: string | null
  created_at: Date
  diagnosis: string
  recommendations: string
}

export const CONCLUSION_COLUMNS = 'id, patient_id, doctor_id, appointment_id, created_at, diagnosis, recommendations'

export const toConclusion = (row: ConclusionRow): MedicalConclusion => compact({
  id: row.id,
  patientId: row.patient_id,
  doctorId: row.doctor_id,
  appointmentId: row.appointment_id ?? undefined,
  createdAt: iso(row.created_at)!,
  diagnosis: row.diagnosis,
  recommendations: row.recommendations,
})

export interface ConclusionQuery {
  patientId?: string
  doctorId?: string
  /** Только пациенты, которые записывались к этому врачу (видимость для врача). */
  patientsOfDoctorId?: string
}

export async function listConclusions(q: Queryable, query: ConclusionQuery): Promise<MedicalConclusion[]> {
  const c = new Conditions()
  if (query.patientId) c.add(`patient_id = ${c.param(query.patientId)}`)
  if (query.doctorId) c.add(`doctor_id = ${c.param(query.doctorId)}`)
  if (query.patientsOfDoctorId) c.add(`patient_id IN (SELECT patient_id FROM appointments WHERE doctor_id = ${c.param(query.patientsOfDoctorId)})`)
  const rows = await q.query<ConclusionRow>(`SELECT ${CONCLUSION_COLUMNS} FROM medical_conclusions ${c.where} ORDER BY created_at DESC, id`, c.params)
  return rows.map(toConclusion)
}
