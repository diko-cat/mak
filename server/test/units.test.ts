import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { hashPassword, verifyPassword } from '../src/auth/password.js'
import { ConfigError, loadConfig } from '../src/config.js'
import { createDb } from '../src/db/client.js'
import { assertSeedAllowed, SeedRefusedError } from '../src/db/dev-fixtures.js'
import { migrate } from '../src/db/migrate.js'
import { fitsWorkingHours, weekdayHours, WEEK_ORDER } from '../src/domain/schedule.js'
import { addDays, isDateKey, zonedParts, zonedToUtc } from '../src/domain/time.js'

describe('конфигурация', () => {
  test('production требует настоящий PostgreSQL и secure cookie', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), ConfigError)
    assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'pglite:memory' }), ConfigError)
    const config = loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db:5432/app', SESSION_COOKIE_SECURE: 'false' })
    assert.equal(config.sessionCookieSecure, true)
    assert.equal(config.migrateOnStart, false)
  })

  test('неверный часовой пояс отклоняется', () => {
    assert.throws(() => loadConfig({ CLINIC_TIMEZONE: 'Mars/Olympus' }), ConfigError)
  })
})

describe('сид только для локальной базы', () => {
  test('production и удалённый хост запрещены', () => {
    assert.throws(() => assertSeedAllowed({ env: 'production', databaseUrl: 'postgres://u:p@localhost/x' }), SeedRefusedError)
    assert.throws(() => assertSeedAllowed({ env: 'development', databaseUrl: 'postgres://u:p@db.example.com/x' }), SeedRefusedError)
    assert.doesNotThrow(() => assertSeedAllowed({ env: 'development', databaseUrl: 'postgres://u:p@127.0.0.1/x' }))
    assert.doesNotThrow(() => assertSeedAllowed({ env: 'test', databaseUrl: 'pglite:memory' }))
  })

  test('миграции не создают ни одной строки данных', async () => {
    const db = await createDb('pglite:memory')
    await migrate(db)
    const [row] = await db.query<{ users: number; doctors: number; clinic: number }>(
      'SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM doctors) AS doctors, (SELECT count(*) FROM clinic) AS clinic',
    )
    assert.deepEqual(row, { users: 0, doctors: 0, clinic: 0 })
    assert.deepEqual(await migrate(db), [])
    await db.close()
  })
})

describe('время клиники', () => {
  test('Алматы: местное время ↔ UTC', () => {
    const instant = zonedToUtc('2026-11-30', 9 * 60, 'Asia/Almaty')
    assert.equal(instant.toISOString(), '2026-11-30T04:00:00.000Z')
    assert.deepEqual(zonedParts(instant, 'Asia/Almaty'), { dateKey: '2026-11-30', weekday: 1, minutes: 540 })
  })

  test('переход на летнее время', () => {
    // 29 марта 2026 в Берлине часы переводят с 02:00 на 03:00.
    assert.equal(zonedToUtc('2026-03-29', 10 * 60, 'Europe/Berlin').toISOString(), '2026-03-29T08:00:00.000Z')
    assert.equal(zonedToUtc('2026-03-28', 10 * 60, 'Europe/Berlin').toISOString(), '2026-03-28T09:00:00.000Z')
  })

  test('даты', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.ok(isDateKey('2028-02-29'))
    assert.ok(!isDateKey('2026-02-30'))
  })

  test('приём должен целиком помещаться в рабочие часы', () => {
    const schedule = { active: true, workingHours: weekdayHours('09:00', '17:00', WEEK_ORDER), absences: [], scheduleOverrides: {} }
    const at = (minutes: number) => zonedToUtc('2026-11-30', minutes, 'Asia/Almaty')
    assert.ok(fitsWorkingHours(schedule, at(16 * 60 + 30), 30, 'Asia/Almaty'))
    assert.ok(!fitsWorkingHours(schedule, at(16 * 60 + 30), 45, 'Asia/Almaty'))
    assert.ok(!fitsWorkingHours({ ...schedule, absences: [{ from: '2026-11-30', to: '2026-11-30', reason: 'Отпуск' }] }, at(600), 30, 'Asia/Almaty'))
    assert.ok(!fitsWorkingHours({ ...schedule, active: false }, at(600), 30, 'Asia/Almaty'))
  })
})

describe('пароли', () => {
  test('хеш со своей солью и проверка', async () => {
    const first = await hashPassword('correct horse')
    const second = await hashPassword('correct horse')
    assert.notEqual(first, second)
    assert.ok(!first.includes('correct'))
    assert.ok(await verifyPassword('correct horse', first))
    assert.ok(!(await verifyPassword('wrong horse', first)))
    assert.ok(!(await verifyPassword('correct horse', 'garbage')))
  })
})
