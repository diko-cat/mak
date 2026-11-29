import type { Queryable } from '../db/client.js'
import { compact, Conditions, iso } from './sql.js'

export type LabTestStatus = 'ordered' | 'in-progress' | 'ready'
export interface LabIndicator { name: string; value: number; unit: string; min: number; max: number }

export interface LabTest {
  id: string
  patientId: string
  doctorId: string
  appointmentId?: string
  name: string
  orderedAt: string
  resultAt?: string
  status: LabTestStatus
  result?: string
  indicators?: LabIndicator[]
}

interface LabTestRow {
  id: string
  patient_id: string
  doctor_id: string
  appointment_id: string | null
  name: string
  ordered_at: Date
  result_at: Date | null
  status: LabTestStatus
  result: string | null
  indicators: LabIndicator[]
}

const COLUMNS = 'id, patient_id, doctor_id, appointment_id, name, ordered_at, result_at, status, result, indicators'

const toLabTest = (row: LabTestRow): LabTest => compact({
  id: row.id,
  patientId: row.patient_id,
  doctorId: row.doctor_id,
  appointmentId: row.appointment_id ?? undefined,
  name: row.name,
  orderedAt: iso(row.ordered_at)!,
  resultAt: iso(row.result_at),
  status: row.status,
  result: row.result ?? undefined,
  indicators: row.indicators?.length ? row.indicators : undefined,
})

export interface LabTestQuery {
  patientId?: string
  /** Только пациенты, которые записывались к этому врачу (видимость для врача). */
  patientsOfDoctorId?: string
}

export async function listLabTests(q: Queryable, query: LabTestQuery): Promise<LabTest[]> {
  const c = new Conditions()
  if (query.patientId) c.add(`patient_id = ${c.param(query.patientId)}`)
  if (query.patientsOfDoctorId) c.add(`patient_id IN (SELECT patient_id FROM appointments WHERE doctor_id = ${c.param(query.patientsOfDoctorId)})`)
  const rows = await q.query<LabTestRow>(`SELECT ${COLUMNS} FROM lab_tests ${c.where} ORDER BY ordered_at DESC, id`, c.params)
  return rows.map(toLabTest)
}

export async function getLabTest(q: Queryable, id: string, options: { forUpdate?: boolean } = {}): Promise<LabTest | null> {
  const [row] = await q.query<LabTestRow>(`SELECT ${COLUMNS} FROM lab_tests WHERE id = $1${options.forUpdate ? ' FOR UPDATE' : ''}`, [id])
  return row ? toLabTest(row) : null
}

export async function insertLabTest(q: Queryable, input: { patientId: string; doctorId: string; appointmentId?: string; name: string }): Promise<LabTest> {
  const [row] = await q.query<LabTestRow>(
    `INSERT INTO lab_tests (patient_id, doctor_id, appointment_id, name) VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [input.patientId, input.doctorId, input.appointmentId ?? null, input.name],
  )
  return toLabTest(row)
}

export async function updateLabTestRow(q: Queryable, id: string, patch: { status: LabTestStatus; result?: string }): Promise<LabTest> {
  const withResult = patch.result !== undefined
  const [row] = await q.query<LabTestRow>(
    `UPDATE lab_tests
        SET status = $2,
            result = CASE WHEN $3::boolean THEN $4 ELSE result END,
            result_at = CASE WHEN $3::boolean THEN now() ELSE result_at END
      WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, patch.status, withResult, patch.result ?? null],
  )
  return toLabTest(row)
}
