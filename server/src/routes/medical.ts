import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requirePermission, requireUser, type SessionUser } from '../http/auth-context.js'
import { badRequest, forbidden, notFound } from '../http/errors.js'
import type { Queryable } from '../db/client.js'
import { listConclusions } from '../models/conclusions.js'
import { getLabTest, insertLabTest, listLabTests, updateLabTestRow, type LabTestStatus } from '../models/lab-tests.js'
import { idParams, uuid, type IdParams, type RouteDeps } from './common.js'

const NO_ID = '00000000-0000-0000-0000-000000000000'

/** Пациент записывался к этому врачу — врач видит его карту. */
async function isDoctorsPatient(q: Queryable, doctorId: string, patientId: string): Promise<boolean> {
  const rows = await q.query('SELECT 1 FROM appointments WHERE doctor_id = $1 AND patient_id = $2 LIMIT 1', [doctorId, patientId])
  return rows.length > 0
}

/** Анализы: пациент — свои, врач — своих пациентов, администратор (регистратура) — все. */
function labScope(request: FastifyRequest): { user: SessionUser; patientId?: string; patientsOfDoctorId?: string } {
  const user = requireUser(request)
  if (user.role === 'patient') {
    requirePermission(request, 'results:view-own')
    return { user, patientId: user.patientId ?? NO_ID }
  }
  if (user.role === 'doctor') {
    requirePermission(request, 'patients:view-own')
    return { user, patientsOfDoctorId: user.doctorId ?? NO_ID }
  }
  requirePermission(request, 'appointments:view-all')
  return { user }
}

const NEXT_STATUS: Record<LabTestStatus, LabTestStatus | null> = { ordered: 'in-progress', 'in-progress': 'ready', ready: null }

/** Заключения (чтение) и анализы. Заключение пишется при завершении приёма — модуль правил записи. */
export async function medicalRoutes(app: FastifyInstance, { db }: RouteDeps): Promise<void> {
  /**
   * Заключения: пациент — свои; врач — заключения своих пациентов (в том числе других врачей,
   * чтобы видеть историю). Администратору диагнозы не нужны для работы и не выдаются.
   */
  app.get<{ Querystring: { patientId?: string; doctorId?: string } }>('/conclusions', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { patientId: uuid, doctorId: uuid } } },
  }, async (request) => {
    const user = requireUser(request)
    if (user.role === 'patient') {
      requirePermission(request, 'results:view-own')
      return listConclusions(db, { ...request.query, patientId: user.patientId ?? NO_ID })
    }
    if (user.role === 'doctor') {
      requirePermission(request, 'patients:view-own')
      return listConclusions(db, { ...request.query, patientsOfDoctorId: user.doctorId ?? NO_ID })
    }
    throw forbidden('Медицинские заключения доступны пациенту и его врачам.')
  })

  app.get<{ Querystring: { patientId?: string } }>('/lab-tests', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { patientId: uuid } } },
  }, async (request) => {
    const scope = labScope(request)
    return listLabTests(db, {
      patientId: scope.patientId ?? request.query.patientId,
      patientsOfDoctorId: scope.patientsOfDoctorId,
    })
  })

  app.post<{ Body: { patientId: string; doctorId: string; name: string; appointmentId?: string } }>('/lab-tests', {
    schema: {
      body: {
        type: 'object',
        required: ['patientId', 'doctorId', 'name'],
        additionalProperties: false,
        properties: { patientId: uuid, doctorId: uuid, appointmentId: uuid, name: { type: 'string', maxLength: 200 } },
      },
    },
  }, async (request, reply) => {
    const user = requireUser(request)
    const input = { ...request.body, name: request.body.name.trim() }
    if (user.role === 'doctor') {
      requirePermission(request, 'appointments:complete')
      if (user.doctorId !== input.doctorId) throw forbidden('Назначать анализы можно только своим пациентам.')
    } else {
      requirePermission(request, 'appointments:view-all')
    }
    if (!input.name) throw badRequest('Укажите название анализа.')
    const created = await db.transaction(async (tx) => {
      const [patient] = await tx.query('SELECT 1 FROM patients WHERE id = $1', [input.patientId])
      if (!patient) throw notFound('PATIENT_NOT_FOUND', 'Пациент не найден.')
      const [doctor] = await tx.query('SELECT 1 FROM doctors WHERE id = $1', [input.doctorId])
      if (!doctor) throw notFound('DOCTOR_NOT_FOUND', 'Врач не найден.')
      if (input.appointmentId) {
        const [appointment] = await tx.query('SELECT 1 FROM appointments WHERE id = $1 AND patient_id = $2 AND doctor_id = $3',
          [input.appointmentId, input.patientId, input.doctorId])
        if (!appointment) throw notFound('APPOINTMENT_NOT_FOUND', 'Запись для анализа не найдена.')
      } else if (user.role === 'doctor' && !(await isDoctorsPatient(tx, input.doctorId, input.patientId))) {
        throw forbidden('Назначать анализы можно только своим пациентам.')
      }
      return insertLabTest(tx, input)
    })
    return reply.status(201).send(created)
  })

  /** Статус идёт строго по порядку: ordered → in-progress → ready; результат — только у готового. */
  app.patch<{ Params: IdParams; Body: { status?: LabTestStatus; result?: string } }>('/lab-tests/:id', {
    schema: {
      params: idParams,
      body: {
        type: 'object',
        additionalProperties: false,
        properties: { status: { type: 'string', enum: ['ordered', 'in-progress', 'ready'] }, result: { type: 'string', maxLength: 5000 } },
      },
    },
  }, async (request) => {
    const user = requireUser(request)
    if (user.role === 'doctor') requirePermission(request, 'appointments:complete')
    else requirePermission(request, 'appointments:view-all')
    return db.transaction(async (tx) => {
      const test = await getLabTest(tx, request.params.id, { forUpdate: true })
      const visible = test && (user.role !== 'doctor' || await isDoctorsPatient(tx, user.doctorId ?? NO_ID, test.patientId))
      if (!test || !visible) throw notFound('LAB_TEST_NOT_FOUND', 'Анализ не найден.')
      let status = test.status
      if (request.body.status) {
        if (NEXT_STATUS[test.status] !== request.body.status) {
          throw badRequest('Статус анализа можно менять только по порядку.', 'INVALID_STATUS_TRANSITION')
        }
        status = request.body.status
      }
      if (request.body.result !== undefined && status !== 'ready') {
        throw badRequest('Результат можно внести, когда анализ готов.', 'INVALID_STATUS_TRANSITION')
      }
      return updateLabTestRow(tx, test.id, { status, result: request.body.result?.trim() })
    })
  })
}
