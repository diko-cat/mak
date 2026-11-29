import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { createTestContext, idOf, type TestContext } from './helpers.js'

let ctx: TestContext
let cookies: Record<'admin' | 'doctor' | 'doctor2' | 'patient' | 'patient2', string>

before(async () => {
  ctx = await createTestContext()
  cookies = {
    admin: await ctx.login('admin@sana.test'),
    doctor: await ctx.login('doctor@sana.test'),
    doctor2: await ctx.login('doctor2@sana.test'),
    patient: await ctx.login('patient@sana.test'),
    patient2: await ctx.login('patient2@sana.test'),
  }
})
after(() => ctx.close())

const get = (url: string, cookie?: string) => ctx.app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} })
const send = (method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload: unknown, cookie?: string) =>
  ctx.app.inject({ method, url, payload: payload as object, headers: cookie ? { cookie } : {} })

const patientIdOf = (email: string) => idOf(ctx.db, 'SELECT patient_id AS id FROM users WHERE email = $1', [email])
const doctorIdOf = (email: string) => idOf(ctx.db, 'SELECT doctor_id AS id FROM users WHERE email = $1', [email])

describe('публичные данные', () => {
  test('клиника, врачи и услуги доступны без входа', async () => {
    assert.equal((await get('/api/health')).json().status, 'ok')
    assert.equal((await get('/api/clinic')).json().name, 'Клиника «Сана»')
    const doctors = (await get('/api/doctors')).json()
    assert.equal(doctors.length, 8)
    assert.deepEqual(Object.keys(doctors[0].workingHours).sort(), ['0', '1', '2', '3', '4', '5', '6'])
    assert.equal((await get('/api/services')).json().length, 10)
    const one = await get(`/api/doctors/${doctors[0].id}`)
    assert.equal(one.json().name, doctors[0].name)
  })

  test('причину «Больничный» видит только администратор', async () => {
    const doctorId = await doctorIdOf('doctor3@sana.test')
    await ctx.db.query("INSERT INTO doctor_absences (doctor_id, from_date, to_date, reason) VALUES ($1, '2030-01-01', '2030-01-05', 'Больничный')", [doctorId])
    const publicView = (await get(`/api/doctors/${doctorId}`)).json()
    assert.equal(publicView.absences.at(-1).reason, 'Другое')
    const adminView = (await get(`/api/doctors/${doctorId}`, cookies.admin)).json()
    assert.equal(adminView.absences.at(-1).reason, 'Больничный')
  })

  test('ответы не кешируются', async () => {
    assert.equal((await get('/api/services')).headers['cache-control'], 'no-store')
  })
})

describe('формат ошибок', () => {
  test('неизвестный адрес и неверный id', async () => {
    const missing = await get('/api/nope')
    assert.equal(missing.statusCode, 404)
    assert.deepEqual(missing.json(), { error: { code: 'NOT_FOUND', message: 'Такого адреса API нет.' } })
    const badId = await get('/api/doctors/not-a-uuid')
    assert.equal(badId.statusCode, 400)
    assert.equal(badId.json().error.code, 'VALIDATION_ERROR')
  })

  test('пустое тело с заголовком JSON принимается, битый JSON — нет', async () => {
    const created = (await send('POST', '/api/services', { name: 'Пустое тело', category: 'Тест', price: 1, durationMinutes: 30 }, cookies.admin)).json()
    const removed = await ctx.app.inject({ method: 'DELETE', url: `/api/services/${created.id}`, headers: { cookie: cookies.admin, 'content-type': 'application/json' } })
    assert.equal(removed.statusCode, 200)
    assert.equal(removed.json().status, 'deleted')
    const broken = await ctx.app.inject({ method: 'POST', url: '/api/call-requests', payload: '{"name":', headers: { 'content-type': 'application/json' } })
    assert.equal(broken.statusCode, 400)
    const poisoned = await ctx.app.inject({ method: 'POST', url: '/api/call-requests', payload: '{"__proto__":{"x":1},"name":"Аня","phone":"+7 701 000 00 09"}', headers: { 'content-type': 'application/json' } })
    assert.equal(poisoned.statusCode, 400)
  })

  test('text/plain не принимается', async () => {
    const response = await ctx.app.inject({ method: 'POST', url: '/api/call-requests', payload: 'name=x', headers: { 'content-type': 'text/plain' } })
    assert.equal(response.statusCode, 415)
  })
})

describe('данные пациентов закрыты без входа', () => {
  for (const url of ['/api/appointments', '/api/patients', '/api/conclusions', '/api/lab-tests', '/api/call-requests']) {
    test(`${url} → 401`, async () => {
      const response = await get(url)
      assert.equal(response.statusCode, 401)
      assert.equal(response.json().error.code, 'UNAUTHORIZED')
    })
  }

  test('просроченная сессия и отключённый аккаунт не действуют', async () => {
    const cookie = await ctx.login('patient3@sana.test')
    await ctx.db.query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = (SELECT id FROM users WHERE email = 'patient3@sana.test')")
    assert.equal((await get('/api/appointments', cookie)).statusCode, 401)
    const second = await ctx.login('patient4@sana.test')
    await ctx.db.query("UPDATE users SET disabled_at = now() WHERE email = 'patient4@sana.test'")
    assert.equal((await get('/api/appointments', second)).statusCode, 401)
    await ctx.db.query("UPDATE users SET disabled_at = NULL WHERE email = 'patient4@sana.test'")
  })
})

describe('пациент видит только своё', () => {
  test('записи: чужой фильтр игнорируется, чужая запись — 404', async () => {
    const own = await patientIdOf('patient@sana.test')
    const other = await patientIdOf('patient2@sana.test')
    const list = (await get(`/api/appointments?patientId=${other}`, cookies.patient)).json()
    assert.ok(list.length > 0)
    assert.ok(list.every((appointment: { patientId: string }) => appointment.patientId === own))
    const foreignId = await idOf(ctx.db, 'SELECT id FROM appointments WHERE patient_id = $1 LIMIT 1', [other])
    assert.equal((await get(`/api/appointments/${foreignId}`, cookies.patient)).statusCode, 404)
  })

  test('пациенты, заключения, анализы', async () => {
    const own = await patientIdOf('patient@sana.test')
    const patients = (await get('/api/patients', cookies.patient)).json()
    assert.deepEqual(patients.map((patient: { id: string }) => patient.id), [own])
    const conclusions = (await get('/api/conclusions', cookies.patient)).json()
    assert.ok(conclusions.length > 0 && conclusions.every((entry: { patientId: string }) => entry.patientId === own))
    const tests = (await get(`/api/lab-tests?patientId=${await patientIdOf('patient2@sana.test')}`, cookies.patient)).json()
    assert.ok(tests.length > 0 && tests.every((entry: { patientId: string }) => entry.patientId === own))
  })

  test('администрирование недоступно', async () => {
    assert.equal((await get('/api/call-requests', cookies.patient)).statusCode, 403)
    assert.equal((await send('POST', '/api/services', { name: 'Тест', category: 'Тест', price: 1, durationMinutes: 30 }, cookies.patient)).statusCode, 403)
  })
})

describe('врач видит своих пациентов', () => {
  test('записи и пациенты', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const appointments = (await get('/api/appointments', cookies.doctor)).json()
    assert.ok(appointments.length > 0 && appointments.every((entry: { doctorId: string }) => entry.doctorId === doctorId))
    const patients = (await get('/api/patients', cookies.doctor)).json()
    const ownPatientIds = new Set(appointments.map((entry: { patientId: string }) => entry.patientId))
    assert.equal(patients.length, ownPatientIds.size)
  })

  test('анализ чужому пациенту назначить нельзя', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const stranger = await patientIdOf('patient5@sana.test')
    const response = await send('POST', '/api/lab-tests', { patientId: stranger, doctorId, name: 'Ферритин' }, cookies.doctor)
    assert.equal(response.statusCode, 403)
    const asOther = await send('POST', '/api/lab-tests', { patientId: await patientIdOf('patient@sana.test'), doctorId: await doctorIdOf('doctor2@sana.test'), name: 'Ферритин' }, cookies.doctor)
    assert.equal(asOther.statusCode, 403)
  })

  test('анализ: назначить своему пациенту и провести по статусам', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const patientId = await patientIdOf('patient@sana.test')
    const created = await send('POST', '/api/lab-tests', { patientId, doctorId, name: '  Ферритин  ' }, cookies.doctor)
    assert.equal(created.statusCode, 201)
    const test = created.json()
    assert.equal(test.name, 'Ферритин')
    assert.equal(test.status, 'ordered')
    const skip = await send('PATCH', `/api/lab-tests/${test.id}`, { status: 'ready' }, cookies.doctor)
    assert.equal(skip.json().error.code, 'INVALID_STATUS_TRANSITION')
    const early = await send('PATCH', `/api/lab-tests/${test.id}`, { result: 'Норма' }, cookies.doctor)
    assert.equal(early.json().error.code, 'INVALID_STATUS_TRANSITION')
    assert.equal((await send('PATCH', `/api/lab-tests/${test.id}`, { status: 'in-progress' }, cookies.doctor)).json().status, 'in-progress')
    const ready = (await send('PATCH', `/api/lab-tests/${test.id}`, { status: 'ready', result: 'В норме' }, cookies.admin)).json()
    assert.equal(ready.status, 'ready')
    assert.equal(ready.result, 'В норме')
    assert.ok(ready.resultAt)
    // Другой врач этот анализ не видит.
    assert.equal((await send('PATCH', `/api/lab-tests/${test.id}`, { result: 'x' }, cookies.doctor2)).statusCode, 404)
  })

  test('администратор не читает диагнозы', async () => {
    assert.equal((await get('/api/conclusions', cookies.admin)).statusCode, 403)
  })
})

describe('администратор: врачи и график', () => {
  test('создание с проверкой, график по умолчанию, правка, удаление', async () => {
    const invalid = await send('POST', '/api/doctors', { name: 'Ли', specialty: 'Терапевт', experienceYears: 3 }, cookies.admin)
    assert.equal(invalid.statusCode, 400)
    assert.equal(invalid.json().error.message, 'Укажите имя и фамилию врача.')
    const created = await send('POST', '/api/doctors', { name: 'Новый Врач', specialty: 'Терапевт', experienceYears: 3, description: '', room: '', id: 'ignored' }, cookies.admin)
    assert.equal(created.statusCode, 201)
    const doctor = created.json()
    assert.equal(doctor.initials, 'НВ')
    assert.equal(doctor.room, undefined)
    assert.deepEqual(doctor.workingHours[1], { start: '09:00', end: '17:00' })
    const updated = (await send('PATCH', `/api/doctors/${doctor.id}`, { active: false }, cookies.admin)).json()
    assert.equal(updated.active, false)
    assert.equal(updated.name, 'Новый Врач')
    assert.equal((await send('DELETE', `/api/doctors/${doctor.id}`, undefined, cookies.admin)).json().status, 'deleted')
    assert.equal((await get(`/api/doctors/${doctor.id}`)).statusCode, 404)
  })

  test('врача с историей удалить нельзя', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const response = await send('DELETE', `/api/doctors/${doctorId}`, undefined, cookies.admin)
    assert.equal(response.statusCode, 409)
    assert.equal(response.json().error.code, 'DOCTOR_HAS_APPOINTMENTS')
  })

  test('график: проверка, сохранение и выпавшие приёмы', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const bad = await send('PUT', `/api/doctors/${doctorId}/schedule`, { workingHours: { 1: { start: '10:00', end: '10:15' } }, absences: [] }, cookies.admin)
    assert.equal(bad.json().error.message, 'Конец раньше начала или интервал короче 30 минут: Пн.')
    const badRange = await send('PUT', `/api/doctors/${doctorId}/schedule`, { workingHours: {}, absences: [{ from: '2030-01-05', to: '2030-01-01', reason: 'Отпуск' }] }, cookies.admin)
    assert.equal(badRange.json().error.code, 'INVALID_ABSENCE_RANGE')

    const current = await send('POST', `/api/doctors/${doctorId}/schedule-conflicts`, {}, cookies.admin)
    assert.deepEqual(current.json(), [])
    const allOff = await send('POST', `/api/doctors/${doctorId}/schedule-conflicts`, { workingHours: {} }, cookies.admin)
    const upcoming = (await get(`/api/appointments?doctorId=${doctorId}&from=${new Date().toISOString()}`, cookies.admin)).json()
      .filter((entry: { status: string }) => entry.status === 'requested' || entry.status === 'confirmed')
    assert.equal(allOff.json().length, upcoming.length)
    const closed = await send('POST', `/api/doctors/${doctorId}/schedule-conflicts`, { active: false }, cookies.admin)
    assert.equal(closed.json().length, upcoming.length)

    const saved = await send('PUT', `/api/doctors/${doctorId}/schedule`, {
      workingHours: { 1: { start: '08:00', end: '20:00' }, 2: null },
      absences: [{ from: '2030-02-01', to: '2030-02-03', reason: 'Обучение' }],
      scheduleOverrides: { '2030-03-01': null, '2030-03-02': { start: '10:00', end: '12:00' } },
    }, cookies.admin)
    assert.equal(saved.statusCode, 200)
    const doctor = saved.json()
    assert.deepEqual(doctor.workingHours[1], { start: '08:00', end: '20:00' })
    assert.equal(doctor.workingHours[3], null)
    assert.deepEqual(doctor.absences, [{ from: '2030-02-01', to: '2030-02-03', reason: 'Обучение' }])
    assert.deepEqual(doctor.scheduleOverrides, { '2030-03-01': null, '2030-03-02': { start: '10:00', end: '12:00' } })
  })

  test('врач не может менять график', async () => {
    const doctorId = await doctorIdOf('doctor@sana.test')
    const response = await send('PUT', `/api/doctors/${doctorId}/schedule`, { workingHours: {}, absences: [] }, cookies.doctor)
    assert.equal(response.statusCode, 403)
  })
})

describe('администратор: услуги', () => {
  test('создание, правка цены, удаление и архив', async () => {
    const negative = await send('POST', '/api/services', { name: 'Массаж', category: 'Терапия', price: -1, durationMinutes: 30 }, cookies.admin)
    assert.equal(negative.json().error.message, 'Цена не может быть отрицательной.')
    const created = (await send('POST', '/api/services', { name: 'Массаж', category: 'Терапия', price: 8000, durationMinutes: 30, specialty: '' }, cookies.admin)).json()
    assert.equal(created.specialty, undefined)
    assert.equal(created.active, true)
    assert.equal((await send('PATCH', `/api/services/${created.id}`, { price: 9000 }, cookies.admin)).json().price, 9000)
    assert.equal((await send('DELETE', `/api/services/${created.id}`, undefined, cookies.admin)).json().status, 'deleted')

    const used = await idOf(ctx.db, 'SELECT service_id AS id FROM appointments LIMIT 1')
    assert.equal((await send('DELETE', `/api/services/${used}`, undefined, cookies.admin)).json().status, 'archived')
    const archived = (await get('/api/services')).json().find((service: { id: string }) => service.id === used)
    assert.equal(archived.active, false)
  })
})

describe('заявки на звонок', () => {
  test('гость оставляет заявку, администратор обрабатывает', async () => {
    const invalid = await send('POST', '/api/call-requests', { name: 'А', phone: '123' }, undefined)
    assert.equal(invalid.json().error.message, 'Укажите, как к вам обращаться.')
    const created = await send('POST', '/api/call-requests', { name: ' Айгуль ', phone: '+7 701 111 22 33', preferredTime: '' }, undefined)
    assert.equal(created.statusCode, 201)
    const request = created.json()
    assert.equal(request.name, 'Айгуль')
    assert.equal(request.preferredTime, undefined)
    assert.equal(request.status, 'new')
    const list = (await get('/api/call-requests', cookies.admin)).json()
    assert.equal(list[0].id, request.id)
    assert.equal((await send('PATCH', `/api/call-requests/${request.id}`, { status: 'contacted' }, cookies.admin)).json().status, 'contacted')
    assert.equal((await send('PATCH', `/api/call-requests/${request.id}`, { status: 'contacted' }, cookies.doctor)).statusCode, 403)
  })

  test('частые заявки с одного адреса ограничены', async () => {
    let last = 0
    for (let index = 0; index < 6; index += 1) {
      last = (await ctx.app.inject({ method: 'POST', url: '/api/call-requests', remoteAddress: '203.0.113.9', payload: { name: 'Спам', phone: '+7 700 000 00 00' } })).statusCode
    }
    assert.equal(last, 429)
  })
})

describe('защита от двойного бронирования в базе', () => {
  test('пересекающаяся активная запись врача или пациента отклоняется', async () => {
    const [existing] = await ctx.db.query<{ patient_id: string; doctor_id: string; service_id: string; starts_at: Date; ends_at: Date }>(
      "SELECT patient_id, doctor_id, service_id, starts_at, ends_at FROM appointments WHERE status IN ('requested', 'confirmed') LIMIT 1",
    )
    const otherPatient = await idOf(ctx.db, 'SELECT id FROM patients WHERE id <> $1 LIMIT 1', [existing.patient_id])
    const insert = (patientId: string, doctorId: string, shiftMinutes: number, status = 'requested') => ctx.db.query(
      `INSERT INTO appointments (patient_id, doctor_id, service_id, service_name, price, starts_at, ends_at, status)
       VALUES ($1, $2, $3, 'Тест', 0, $4, $5, $6)`,
      [patientId, doctorId, existing.service_id, new Date(existing.starts_at.getTime() + shiftMinutes * 60_000),
        new Date(existing.ends_at.getTime() + shiftMinutes * 60_000), status],
    )
    await assert.rejects(insert(otherPatient, existing.doctor_id, 10), (error: { code?: string; constraint?: string }) =>
      error.code === '23P01' && error.constraint === 'appointments_doctor_overlap')
    const otherDoctor = await idOf(ctx.db, 'SELECT id FROM doctors WHERE id <> $1 LIMIT 1', [existing.doctor_id])
    await assert.rejects(insert(existing.patient_id, otherDoctor, 10), (error: { constraint?: string }) =>
      error.constraint === 'appointments_patient_overlap')
    // Отменённая запись время не занимает, а запись встык — не пересечение.
    await insert(otherPatient, existing.doctor_id, 10, 'cancelled')
    const duration = (existing.ends_at.getTime() - existing.starts_at.getTime()) / 60_000
    await insert(otherPatient, existing.doctor_id, duration)
  })
})
