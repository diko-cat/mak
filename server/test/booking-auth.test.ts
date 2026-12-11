import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { addDays, todayKey, zonedToUtc } from '../src/domain/time.js'
import { createTestContext, idOf, type TestContext } from './helpers.js'

const PASSWORD = 'test-password-only'
let ctx: TestContext
let adminCookie: string
let doctorCookie: string
let doctor2Cookie: string
let patientCookie: string
let patient2Cookie: string
let doctorId: string
let doctor2Id: string
let patientId: string
let patient2Id: string
let serviceId: string
let neuroServiceId: string

before(async () => {
  ctx = await createTestContext()
  adminCookie = await ctx.login('admin@sana.test')
  doctorCookie = await ctx.login('doctor@sana.test')
  doctor2Cookie = await ctx.login('doctor2@sana.test')
  patientCookie = await ctx.login('patient@sana.test')
  patient2Cookie = await ctx.login('patient2@sana.test')
  doctorId = await idOf(ctx.db, "SELECT doctor_id AS id FROM users WHERE email = 'doctor@sana.test'")
  doctor2Id = await idOf(ctx.db, "SELECT doctor_id AS id FROM users WHERE email = 'doctor2@sana.test'")
  patientId = await idOf(ctx.db, "SELECT patient_id AS id FROM users WHERE email = 'patient@sana.test'")
  patient2Id = await idOf(ctx.db, "SELECT patient_id AS id FROM users WHERE email = 'patient2@sana.test'")
  serviceId = await idOf(ctx.db, "SELECT id FROM services WHERE name = 'ЭКГ с расшифровкой'")
  neuroServiceId = await idOf(ctx.db, "SELECT id FROM services WHERE name = 'Приём невролога'")
})

after(async () => ctx.close())

const send = (method: 'POST' | 'GET', url: string, payload?: unknown, cookie?: string, remoteAddress?: string) => ctx.app.inject({
  method, url, ...(payload === undefined ? {} : { payload: payload as object }), headers: cookie ? { cookie } : {},
  ...(remoteAddress ? { remoteAddress } : {}),
})
const futureDate = (offset = 20) => addDays(todayKey('Asia/Almaty'), offset)
const at = (date: string, hour: number, minute = 0) => zonedToUtc(date, hour * 60 + minute, 'Asia/Almaty').toISOString()

async function book(options: { date?: string; hour?: number; minute?: number; patient?: string; doctor?: string; service?: string; note?: string } = {}) {
  return send('POST', '/api/appointments', {
    patientId: options.patient ?? patientId,
    doctorId: options.doctor ?? doctorId,
    serviceId: options.service ?? serviceId,
    startsAt: at(options.date ?? futureDate(), options.hour ?? 10, options.minute ?? 0),
    note: options.note ?? 'Плановая консультация',
  }, patientCookie)
}

describe('авторизация и сессии', () => {
  test('регистрация создаёт пациента, хеширует пароль и сразу открывает сессию', async () => {
    const registration = await send('POST', '/api/auth/register', {
      name: '  Мария   Новая  ', email: ' New.Patient@Example.COM ', phone: '+7 (700) 123-45-67', password: 'strong-password',
    })
    assert.equal(registration.statusCode, 201)
    assert.equal(registration.json().name, 'Мария Новая')
    assert.equal(registration.json().email, 'new.patient@example.com')
    assert.equal(registration.json().role, 'patient')
    assert.equal(typeof registration.json().patientId, 'string')
    const cookie = String(registration.headers['set-cookie']).split(';')[0]
    assert.ok(cookie.startsWith(`${ctx.config.sessionCookieName}=`))
    assert.equal((await send('GET', '/api/auth/session', undefined, cookie)).json().id, registration.json().id)
    const ownPatient = await send('GET', `/api/patients/${registration.json().patientId}`, undefined, cookie)
    assert.equal(ownPatient.statusCode, 200)
    assert.equal(ownPatient.json().email, 'new.patient@example.com')
    const anotherPatient = await send('GET', `/api/patients/${patientId}`, undefined, cookie)
    assert.equal(anotherPatient.statusCode, 404)

    const [account] = await ctx.db.query<{ name: string; email: string; phone: string; patient_id: string; password_hash: string }>(
      `SELECT u.name, u.email, p.phone, u.patient_id, u.password_hash
         FROM users u JOIN patients p ON p.id = u.patient_id WHERE u.id = $1`,
      [registration.json().id],
    )
    assert.equal(account.name, 'Мария Новая')
    assert.equal(account.email, 'new.patient@example.com')
    assert.equal(account.phone, '+7 (700) 123-45-67')
    assert.equal(account.patient_id, registration.json().patientId)
    assert.notEqual(account.password_hash, 'strong-password')
    assert.match(account.password_hash, /^scrypt\$/)

    const login = await send('POST', '/api/auth/login', { email: 'NEW.PATIENT@example.com', password: 'strong-password' })
    assert.equal(login.statusCode, 200)
    assert.equal(login.json().id, registration.json().id)
  })

  test('повторный email и некорректные данные отклоняются без лишних записей', async () => {
    const duplicate = await send('POST', '/api/auth/register', {
      name: 'Другой Пациент', email: 'patient@sana.test', phone: '+7 700 123 45 67', password: 'strong-password',
    })
    assert.equal(duplicate.statusCode, 409)
    assert.equal(duplicate.json().error.code, 'ACCOUNT_EXISTS')

    const weakPassword = await send('POST', '/api/auth/register', {
      name: 'Новый Пациент', email: 'weak@example.com', phone: '+7 700 123 45 67', password: 'short',
    })
    assert.equal(weakPassword.statusCode, 400)
    assert.equal(weakPassword.json().error.code, 'VALIDATION_ERROR')
    assert.equal((await ctx.db.query("SELECT id FROM users WHERE email = 'weak@example.com'")).length, 0)
    assert.equal((await ctx.db.query("SELECT id FROM patients WHERE email = 'weak@example.com'")).length, 0)
  })

  test('вход выдаёт 32-байтовый токен, хеш хранится в базе, выход отзывает сессию', async () => {
    const response = await send('POST', '/api/auth/login', { email: 'PATIENT@sana.test ', password: PASSWORD })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), {
      id: await idOf(ctx.db, "SELECT id FROM users WHERE email = 'patient@sana.test'"),
      name: 'Алия Турсунова', email: 'patient@sana.test', role: 'patient', patientId,
    })
    const setCookie = response.headers['set-cookie']
    assert.ok(setCookie)
    const cookie = String(setCookie).split(';')[0]
    const token = cookie.slice(cookie.indexOf('=') + 1)
    assert.equal(Buffer.from(token, 'base64url').length, 32)
    const [session] = await ctx.db.query<{ token_hash: string }>('SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [response.json().id])
    assert.notEqual(session.token_hash, token)
    assert.equal((await send('GET', '/api/auth/session', undefined, cookie)).statusCode, 200)
    const logout = await send('POST', '/api/auth/logout', {}, cookie)
    assert.equal(logout.statusCode, 204)
    assert.equal((await send('GET', '/api/auth/session', undefined, cookie)).statusCode, 401)
    assert.equal((await ctx.db.query('SELECT id FROM sessions WHERE token_hash = $1', [session.token_hash])).length, 0)
  })

  test('несуществующий email и неверный пароль имеют одинаковый ответ; отключённый пользователь не входит', async () => {
    const wrongPassword = await send('POST', '/api/auth/login', { email: 'patient@sana.test', password: 'wrong-password' })
    const unknownUser = await send('POST', '/api/auth/login', { email: 'nobody@sana.test', password: 'wrong-password' })
    assert.equal(wrongPassword.statusCode, 401)
    assert.deepEqual(unknownUser.json(), wrongPassword.json())
    await ctx.db.query("UPDATE users SET disabled_at = now() WHERE email = 'patient2@sana.test'")
    const disabled = await send('POST', '/api/auth/login', { email: 'patient2@sana.test', password: PASSWORD })
    assert.equal(disabled.statusCode, 401)
    await ctx.db.query("UPDATE users SET disabled_at = NULL WHERE email = 'patient2@sana.test'")
  })

  test('просроченная сессия не авторизует запрос', async () => {
    const cookie = await ctx.login('patient@sana.test')
    const token = cookie.split('=')[1]
    const { hashSessionToken } = await import('../src/http/auth-context.js')
    await ctx.db.query('UPDATE sessions SET expires_at = now() - interval \'1 minute\' WHERE token_hash = $1', [hashSessionToken(token)])
    const response = await send('GET', '/api/auth/session', undefined, cookie)
    assert.equal(response.statusCode, 401)
    assert.equal(response.json().error.code, 'UNAUTHORIZED')
  })

  test('частые попытки входа ограничены', async () => {
    const remoteAddress = '198.51.100.42'
    for (let index = 0; index < 10; index++) {
      const response = await send('POST', '/api/auth/login', { email: `unknown${index}@sana.test`, password: 'wrong-password' }, undefined, remoteAddress)
      assert.equal(response.statusCode, 401)
    }
    const limited = await send('POST', '/api/auth/login', { email: 'last@sana.test', password: 'wrong-password' }, undefined, remoteAddress)
    assert.equal(limited.statusCode, 429)
    assert.equal(limited.json().error.code, 'RATE_LIMITED')
  })
})

describe('слоты и создание записи', () => {
  test('слоты учитывают расписание, прошлое время, занятость и неактивного врача', async () => {
    const date = futureDate(25)
    const response = await send('GET', `/api/doctors/${doctorId}/slots?date=${date}&durationMinutes=30&patientId=${patientId}`)
    assert.equal(response.statusCode, 200)
    const slot = response.json().find((item: { startsAt: string }) => item.startsAt === at(date, 10))
    assert.deepEqual(slot, { startsAt: at(date, 10), available: true })

    const created = await book({ date, hour: 10 })
    assert.equal(created.statusCode, 201)
    assert.equal(created.json().serviceName, 'ЭКГ с расшифровкой')
    assert.equal(created.json().endsAt, at(date, 10, 30))
    const busy = await send('GET', `/api/doctors/${doctorId}/slots?date=${date}&durationMinutes=30&patientId=${patient2Id}`)
    assert.equal(busy.json().find((item: { startsAt: string }) => item.startsAt === at(date, 10)).reason, 'busy')
    const ignored = await send('GET', `/api/doctors/${doctorId}/slots?date=${date}&durationMinutes=30&ignoreAppointmentId=${created.json().id}&patientId=${patient2Id}`)
    assert.equal(ignored.json().find((item: { startsAt: string }) => item.startsAt === at(date, 10)).available, true)

    const pastDate = addDays(todayKey('Asia/Almaty'), -1)
    const pastSlots = await send('GET', `/api/doctors/${doctorId}/slots?date=${pastDate}&durationMinutes=30`)
    assert.ok(pastSlots.json().length > 0)
    assert.ok(pastSlots.json().every((item: { reason?: string }) => item.reason === 'past'))
    const inactiveId = await idOf(ctx.db, "SELECT id FROM doctors WHERE active = false LIMIT 1")
    assert.deepEqual((await send('GET', `/api/doctors/${inactiveId}/slots?date=${date}`)).json(), [])
    const availability = await send('GET', `/api/doctors/${doctorId}/availability?dates=${date}%2C${addDays(date, 1)}&durationMinutes=30`)
    assert.equal(availability.statusCode, 200)
    assert.equal(availability.json()[date], 28)

    const absentDate = futureDate(61)
    await ctx.db.query("INSERT INTO doctor_absences (doctor_id, from_date, to_date, reason) VALUES ($1, $2, $2, 'Отпуск')", [doctorId, absentDate])
    assert.deepEqual((await send('GET', `/api/doctors/${doctorId}/slots?date=${absentDate}`)).json(), [])
    const overrideDate = futureDate(62)
    await ctx.db.query('INSERT INTO doctor_schedule_overrides (doctor_id, date, start_time, end_time) VALUES ($1, $2, $3, $4)', [doctorId, overrideDate, '13:00', '14:00'])
    const overridden = (await send('GET', `/api/doctors/${doctorId}/slots?date=${overrideDate}`)).json()
    assert.deepEqual(overridden.map((item: { startsAt: string }) => item.startsAt), [at(overrideDate, 13), at(overrideDate, 13, 30)])
  })

  test('отклоняет чужого пациента, прошлое время и время вне графика', async () => {
    const foreign = await send('POST', '/api/appointments', {
      patientId: patient2Id, doctorId, serviceId, startsAt: at(futureDate(), 12), note: 'Проверка доступа',
    }, patientCookie)
    assert.equal(foreign.statusCode, 403)
    assert.equal(foreign.json().error.code, 'FORBIDDEN')

    const past = await book({ date: addDays(todayKey('Asia/Almaty'), -1), hour: 10 })
    assert.equal(past.statusCode, 400)
    assert.equal(past.json().error.code, 'PAST_APPOINTMENT')

    const outside = await book({ hour: 23, minute: 30, service: serviceId })
    assert.equal(outside.statusCode, 400)
    assert.equal(outside.json().error.code, 'OUTSIDE_WORKING_HOURS')

    const noReason = await book({ note: '   ' })
    assert.equal(noReason.json().error.code, 'VALIDATION_ERROR')
    assert.equal(noReason.json().error.message, 'Укажите причину обращения.')

    const inactiveId = await idOf(ctx.db, 'SELECT id FROM doctors WHERE active = false LIMIT 1')
    const inactive = await book({ date: futureDate(26), doctor: inactiveId })
    assert.equal(inactive.json().error.code, 'DOCTOR_INACTIVE')
    const mismatch = await book({ date: futureDate(27), doctor: doctor2Id })
    assert.equal(mismatch.json().error.code, 'DOCTOR_SPECIALTY_MISMATCH')
  })

  test('пациент не может создать две пересекающиеся записи у разных врачей', async () => {
    const date = futureDate(42)
    assert.equal((await book({ date, hour: 10 })).statusCode, 201)
    const conflict = await book({ date, hour: 10, doctor: doctor2Id, service: neuroServiceId })
    assert.equal(conflict.statusCode, 409)
    assert.equal(conflict.json().error.code, 'PATIENT_APPOINTMENT_CONFLICT')
  })

  test('одновременная запись на один слот создаёт ровно одну запись', async () => {
    const date = futureDate(40)
    const results = await Promise.all([book({ date, hour: 10 }), book({ date, hour: 10 })])
    assert.equal(results.filter((response) => response.statusCode === 201).length, 1)
    assert.equal(results.filter((response) => response.statusCode === 409).length, 1)
    const appointments = await ctx.db.query("SELECT id FROM appointments WHERE doctor_id = $1 AND starts_at = $2 AND status IN ('requested', 'confirmed')", [doctorId, at(date, 10)])
    assert.equal(appointments.length, 1)
  })
})

describe('переходы, история и присутствие', () => {
  test('подтверждение, чужая запись, повторный приход, неявка, завершение, перенос и события', async () => {
    const date = futureDate(50)
    const created = await book({ date, hour: 10 })
    assert.equal(created.statusCode, 201)
    const appointmentId = created.json().id

    const foreignCancel = await send('POST', `/api/appointments/${appointmentId}/cancel`, { reason: 'Не моя запись' }, patient2Cookie)
    assert.equal(foreignCancel.statusCode, 403)
    const foreignDoctorCancel = await send('POST', `/api/appointments/${appointmentId}/cancel`, { reason: 'Чужой врач' }, doctor2Cookie)
    assert.equal(foreignDoctorCancel.statusCode, 403)
    const eventLeak = await send('GET', `/api/appointment-events?appointmentId=${appointmentId}`, undefined, patient2Cookie)
    assert.deepEqual(eventLeak.json(), [])

    const confirmed = await send('POST', `/api/appointments/${appointmentId}/confirm`, {}, adminCookie)
    assert.equal(confirmed.statusCode, 200)
    assert.equal(confirmed.json().status, 'confirmed')
    const duplicateConfirm = await send('POST', `/api/appointments/${appointmentId}/confirm`, {}, adminCookie)
    assert.equal(duplicateConfirm.json().error.code, 'INVALID_STATUS_TRANSITION')

    const outsideDay = await send('POST', `/api/appointments/${appointmentId}/arrival`, {}, adminCookie)
    assert.equal(outsideDay.json().error.code, 'NOT_APPOINTMENT_DAY')

    const changedStart = zonedToUtc(todayKey('Asia/Almaty'), 30, 'Asia/Almaty')
    await ctx.db.query('UPDATE appointments SET starts_at = $2, ends_at = $3 WHERE id = $1', [appointmentId, changedStart, new Date(changedStart.getTime() + 30 * 60_000)])
    const arrival1 = await send('POST', `/api/appointments/${appointmentId}/arrival`, {}, doctorCookie)
    const arrival2 = await send('POST', `/api/appointments/${appointmentId}/arrival`, {}, adminCookie)
    assert.equal(arrival1.statusCode, 200)
    assert.equal(arrival2.statusCode, 200)
    assert.equal(arrival1.json().patientArrivedAt, arrival2.json().patientArrivedAt)
    const arrivedNoShow = await send('POST', `/api/appointments/${appointmentId}/no-show`, { reason: 'Не пришёл' }, doctorCookie)
    assert.equal(arrivedNoShow.json().error.code, 'PATIENT_ALREADY_ARRIVED')

    const rescheduled = await send('POST', `/api/appointments/${appointmentId}/reschedule`, {
      startsAt: at(date, 12), reason: 'Перенос регистратурой',
    }, adminCookie)
    assert.equal(rescheduled.statusCode, 200)
    assert.equal(rescheduled.json().rescheduledFrom, changedStart.toISOString())
    assert.equal(rescheduled.json().patientArrivedAt, undefined)

    const pastStart = new Date(Date.now() - 60 * 60_000)
    await ctx.db.query("UPDATE appointments SET starts_at = $2, ends_at = $3 WHERE id = $1", [appointmentId, pastStart, new Date(pastStart.getTime() + 30 * 60_000)])
    const noShowWithoutReason = await send('POST', `/api/appointments/${appointmentId}/no-show`, {}, doctorCookie)
    assert.equal(noShowWithoutReason.json().error.code, 'VALIDATION_ERROR')
    const noShow = await send('POST', `/api/appointments/${appointmentId}/no-show`, { reason: 'Пациент не явился' }, doctorCookie)
    assert.equal(noShow.statusCode, 200)
    assert.equal(noShow.json().status, 'no-show')
    const afterNoShowComplete = await send('POST', `/api/appointments/${appointmentId}/complete`, { diagnosis: 'Достаточно подробное заключение', recommendations: '' }, doctorCookie)
    assert.equal(afterNoShowComplete.json().error.code, 'APPOINTMENT_NOT_CONFIRMED')

    const eventsResponse = await send('GET', `/api/appointment-events?appointmentId=${appointmentId}`, undefined, patientCookie)
    assert.equal(eventsResponse.statusCode, 200)
    const events = eventsResponse.json()
    assert.deepEqual(events.map((event: { type: string }) => event.type), ['created', 'confirmed', 'patient-arrived', 'rescheduled', 'no-show'])
    assert.equal(events[2].actorRole, 'doctor')
    assert.deepEqual(events[3].previous, { status: 'confirmed', startsAt: changedStart.toISOString(), doctorId })
    assert.deepEqual(events[3].next, { status: 'confirmed', startsAt: at(date, 12), doctorId })
    assert.equal(events[3].reason, 'Перенос регистратурой')
  })

  test('отмена, завершение с заключением и недопустимые переходы', async () => {
    const cancelledCreated = await book({ date: futureDate(55), hour: 10 })
    const cancelled = await send('POST', `/api/appointments/${cancelledCreated.json().id}/cancel`, {}, patientCookie)
    assert.equal(cancelled.statusCode, 200)
    assert.equal(cancelled.json().status, 'cancelled')
    const doubleCancel = await send('POST', `/api/appointments/${cancelledCreated.json().id}/cancel`, {}, patientCookie)
    assert.equal(doubleCancel.json().error.code, 'INVALID_STATUS_TRANSITION')

    const adminCancelledCreated = await book({ date: futureDate(55), hour: 11 })
    const adminReasonRequired = await send('POST', `/api/appointments/${adminCancelledCreated.json().id}/cancel`, {}, adminCookie)
    assert.equal(adminReasonRequired.json().error.code, 'VALIDATION_ERROR')
    const adminCancelled = await send('POST', `/api/appointments/${adminCancelledCreated.json().id}/cancel`, { reason: 'Изменение графика' }, adminCookie)
    assert.equal(adminCancelled.statusCode, 200)

    const doctorCancelledCreated = await book({ date: futureDate(55), hour: 12 })
    const doctorReasonRequired = await send('POST', `/api/appointments/${doctorCancelledCreated.json().id}/cancel`, {}, doctorCookie)
    assert.equal(doctorReasonRequired.json().error.code, 'VALIDATION_ERROR')
    const doctorCancelled = await send('POST', `/api/appointments/${doctorCancelledCreated.json().id}/cancel`, { reason: 'Врач заболел' }, doctorCookie)
    assert.equal(doctorCancelled.statusCode, 200)

    const completeCreated = await book({ date: futureDate(56), hour: 10 })
    const id = completeCreated.json().id
    await send('POST', `/api/appointments/${id}/confirm`, {}, adminCookie)
    const pastStart = new Date(Date.now() - 60 * 60_000)
    await ctx.db.query('UPDATE appointments SET starts_at = $2, ends_at = $3 WHERE id = $1', [id, pastStart, new Date(pastStart.getTime() + 30 * 60_000)])
    const completed = await send('POST', `/api/appointments/${id}/complete`, {
      diagnosis: 'Диагноз содержит минимум десять символов', recommendations: 'Контроль через месяц',
    }, doctorCookie)
    assert.equal(completed.statusCode, 200)
    assert.equal(completed.json().appointment.status, 'completed')
    assert.equal(completed.json().conclusion.patientId, patientId)
    const completedEvents = (await send('GET', `/api/appointment-events?appointmentId=${id}`, undefined, doctorCookie)).json()
    assert.deepEqual(completedEvents.map((event: { type: string }) => event.type), ['created', 'confirmed', 'completed'])
    assert.equal(completedEvents.at(-1).previous.status, 'confirmed')
    assert.equal(completedEvents.at(-1).next.status, 'completed')
  })

  test('перенос врачом требует причину и не позволяет назначить другого врача', async () => {
    const created = await book({ date: futureDate(58), hour: 10 })
    const id = created.json().id
    const sameTime = await send('POST', `/api/appointments/${id}/reschedule`, { startsAt: at(futureDate(58), 10), reason: 'Перенос' }, adminCookie)
    assert.equal(sameTime.json().error.code, 'SAME_APPOINTMENT_TIME')
    const noReason = await send('POST', `/api/appointments/${id}/reschedule`, { startsAt: at(futureDate(58), 11) }, doctorCookie)
    assert.equal(noReason.json().error.code, 'VALIDATION_ERROR')
    const transfer = await send('POST', `/api/appointments/${id}/reschedule`, {
      startsAt: at(futureDate(58), 11), doctorId: doctor2Id, reason: 'Перенаправление',
    }, doctorCookie)
    assert.equal(transfer.statusCode, 403)
    assert.equal(transfer.json().error.code, 'FORBIDDEN')
  })

  test('администратор может перенести запись врачу той же специальности', async () => {
    const createdDoctor = await send('POST', '/api/doctors', {
      name: 'Новый кардиолог', specialty: 'Кардиолог', profession: 'physician', description: 'Приём кардиолога', experienceYears: 3,
    }, adminCookie)
    assert.equal(createdDoctor.statusCode, 201)
    const created = await book({ date: futureDate(64), hour: 10 })
    const transfer = await send('POST', `/api/appointments/${created.json().id}/reschedule`, {
      startsAt: at(futureDate(64), 11), doctorId: createdDoctor.json().id,
    }, adminCookie)
    assert.equal(transfer.statusCode, 200)
    assert.equal(transfer.json().doctorId, createdDoctor.json().id)
  })

  test('отдельное заключение сохраняется только своим врачом', async () => {
    const response = await send('POST', '/api/conclusions', {
      patientId, doctorId, diagnosis: 'Независимое заключение врача', recommendations: 'Повторный осмотр',
    }, doctorCookie)
    assert.equal(response.statusCode, 201)
    assert.equal(response.json().patientId, patientId)
    const forbidden = await send('POST', '/api/conclusions', {
      patientId, doctorId, diagnosis: 'Заключение чужого врача', recommendations: '',
    }, doctor2Cookie)
    assert.equal(forbidden.statusCode, 403)
  })

  test('администратор может отметить неявку прошедшего приёма без причины', async () => {
    const created = await book({ date: futureDate(66), hour: 10 })
    const id = created.json().id
    const pastStart = new Date(Date.now() - 2 * 60 * 60_000)
    await ctx.db.query('UPDATE appointments SET starts_at = $2, ends_at = $3 WHERE id = $1', [id, pastStart, new Date(pastStart.getTime() + 30 * 60_000)])
    const noShow = await send('POST', `/api/appointments/${id}/no-show`, {}, adminCookie)
    assert.equal(noShow.statusCode, 200)
    assert.equal(noShow.json().status, 'no-show')
    assert.equal(noShow.json().noShowMarkedBy, 'admin')
  })

  test('отметки врача и история за смену', async () => {
    const date = todayKey('Asia/Almaty')
    const first = await send('POST', '/api/presence/me', {}, doctorCookie)
    const repeated = await send('POST', '/api/presence/me', {}, doctorCookie)
    assert.equal(first.statusCode, 200)
    assert.equal(first.json().arrivedAt, repeated.json().arrivedAt)
    const own = await send('GET', `/api/presence/me?date=${date}`, undefined, doctorCookie)
    assert.equal(own.json().doctorId, doctorId)
    assert.ok((await send('GET', `/api/presence?date=${date}`, undefined, adminCookie)).json().some((entry: { doctorId: string }) => entry.doctorId === doctorId))
    const doctorHistory = await send('GET', `/api/presence/events?date=${date}`, undefined, doctorCookie)
    assert.equal(doctorHistory.json().filter((event: { type: string }) => event.type === 'marked').length, 1)
    const missingReason = await send('POST', '/api/presence/clear', { doctorId }, adminCookie)
    assert.equal(missingReason.json().error.code, 'VALIDATION_ERROR')
    const cleared = await send('POST', '/api/presence/clear', { doctorId, reason: 'Отметка по ошибке' }, adminCookie)
    assert.equal(cleared.statusCode, 204)
    assert.equal((await send('GET', `/api/presence/me?date=${date}`, undefined, doctorCookie)).json(), null)
    const history = await send('GET', `/api/presence/events?date=${date}`, undefined, adminCookie)
    assert.deepEqual(history.json().map((event: { type: string }) => event.type).slice(-2), ['marked', 'cleared'])
    assert.equal(history.json().at(-1).reason, 'Отметка по ошибке')
    const forbidden = await send('GET', `/api/presence?date=${date}`, undefined, patientCookie)
    assert.equal(forbidden.statusCode, 403)
    assert.equal(patient2Id.length, 36)
  })
})
