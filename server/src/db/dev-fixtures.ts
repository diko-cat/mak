import { randomUUID } from 'node:crypto'
import type { Config } from '../config.js'
import { hashPassword } from '../auth/password.js'
import { weekdayHours, WEEK_ORDER, type DoctorAbsence, type WorkingHours } from '../domain/schedule.js'
import { addDays, todayKey, zonedParts, zonedToUtc } from '../domain/time.js'
import { replaceDoctorSchedule } from '../models/doctors.js'
import { databaseHost, type Db, type Queryable } from './client.js'

/**
 * Синтетические данные ТОЛЬКО для локальной разработки: перенесены из прежней демо-базы
 * (`src/api/database.ts`). Миграции их не трогают, сервер сам их не загружает.
 * Все люди, телефоны и адреса вымышлены; email-домен `.test` зарезервирован и не существует.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export class SeedRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SeedRefusedError'
  }
}

/** Сид запрещён в production и для любой базы, кроме локальной (PGlite или localhost). */
export function assertSeedAllowed(config: Pick<Config, 'env' | 'databaseUrl'>): void {
  if (config.env === 'production') throw new SeedRefusedError('NODE_ENV=production: тестовые данные в production не загружаются.')
  const host = databaseHost(config.databaseUrl)
  if (host !== null && !LOCAL_HOSTS.has(host)) {
    throw new SeedRefusedError(`База на хосте «${host}» не локальная: тестовые данные загружаются только в локальную базу.`)
  }
}

const DATA_TABLES = [
  'presence_events', 'doctor_presence', 'appointment_events', 'lab_tests', 'medical_conclusions', 'appointments',
  'sessions', 'users', 'call_requests', 'doctor_schedule_overrides', 'doctor_absences', 'doctor_working_hours',
  'services', 'patients', 'doctors', 'clinic',
]

export async function isDatabaseEmpty(q: Queryable): Promise<boolean> {
  const [row] = await q.query<{ used: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM clinic) OR EXISTS (SELECT 1 FROM users) OR EXISTS (SELECT 1 FROM doctors) AS used',
  )
  return !row.used
}

export interface SeededAccount { email: string; role: 'patient' | 'doctor' | 'admin'; name: string }

interface DoctorSeed {
  key: string
  name: string
  specialty: string
  profession: 'physician' | 'clinical-specialist'
  description: string
  experienceYears: number
  education: string
  rating: number
  accent: string
  room: string
  active?: boolean
  workingHours: WorkingHours
  absences?: DoctorAbsence[]
}

export async function seedDevData(db: Db, options: { timeZone: string; password: string; reset?: boolean; now?: Date }): Promise<SeededAccount[]> {
  const { timeZone, password } = options
  const now = options.now ?? new Date()
  const today = todayKey(timeZone, now)
  const at = (dayOffset: number, hour: number, minute = 0) => zonedToUtc(addDays(today, dayOffset), hour * 60 + minute, timeZone)
  const everyDay = [...WEEK_ORDER]

  const doctors: DoctorSeed[] = [
    { key: 'd1', name: 'Айгерим Сейтова', specialty: 'Кардиолог', profession: 'physician', description: 'Профилактика и лечение заболеваний сердца. Объясняет сложное простыми словами.', experienceYears: 14, education: 'КазНМУ им. С. Асфендиярова, ординатура по кардиологии; стажировка в Национальном научном кардиохирургическом центре', rating: 4.9, accent: 'sage', room: '204', workingHours: weekdayHours('09:00', '23:30', everyDay) },
    { key: 'd2', name: 'Данияр Ахметов', specialty: 'Невролог', profession: 'physician', description: 'Помогает вернуть спокойный сон, ясность и свободу движения.', experienceYears: 11, education: 'Медицинский университет Астана, ординатура по неврологии; курс по лечению головной боли', rating: 4.9, accent: 'blue', room: '208', workingHours: weekdayHours('09:00', '17:00', everyDay) },
    { key: 'd3', name: 'Жанна Ким', specialty: 'Педиатр', profession: 'physician', description: 'Бережно заботится о детях и всегда находит общий язык с родителями.', experienceYears: 16, education: 'КазНМУ им. С. Асфендиярова, ординатура по педиатрии; сертификат IBCLC по грудному вскармливанию', rating: 5.0, accent: 'rose', room: '112', workingHours: weekdayHours('08:00', '16:00', everyDay) },
    { key: 'd4', name: 'Марат Нурланов', specialty: 'Дерматолог', profession: 'physician', description: 'Доказательный подход к здоровью кожи и её ежедневному уходу.', experienceYears: 9, education: 'Медицинский университет Караганды, ординатура по дерматовенерологии; курс дерматоскопии', rating: 4.8, accent: 'sand', room: '305', workingHours: weekdayHours('10:00', '18:00', everyDay) },
    { key: 'd5', name: 'Алина Омарова', specialty: 'Гинеколог', profession: 'physician', description: 'Деликатные консультации и внимание к каждому этапу жизни.', experienceYears: 12, education: 'КазНМУ им. С. Асфендиярова, ординатура по акушерству и гинекологии', rating: 4.9, accent: 'lilac', room: '210', workingHours: weekdayHours('09:00', '17:00', [1, 2, 3, 4, 5]), absences: [{ from: today, to: addDays(today, 9), reason: 'Отпуск' }] },
    { key: 'd6', name: 'Руслан Ибраев', specialty: 'Врач УЗИ', profession: 'physician', description: 'Точная диагностика и подробные ответы сразу после исследования.', experienceYears: 10, education: 'Медицинский университет Семей, ординатура по лучевой диагностике; сертификат экспертного УЗИ', rating: 4.8, accent: 'mint', room: '118', workingHours: weekdayHours('08:00', '14:00', [1, 2, 3, 4, 5, 6]) },
    { key: 'd7', name: 'Гульнара Бекова', specialty: 'Лаборант', profession: 'clinical-specialist', description: 'Аккуратный и почти незаметный забор анализов, результаты — в личном кабинете.', experienceYears: 8, education: 'Медицинский колледж Алматы, специальность «Лабораторная диагностика»', rating: 4.9, accent: 'sage', room: '101', workingHours: weekdayHours('08:00', '12:00', everyDay) },
    { key: 'd8', name: 'Ержан Тулегенов', specialty: 'Кардиолог', profession: 'physician', description: 'Кардиолог-аритмолог. Сейчас в отпуске, запись временно закрыта.', experienceYears: 18, education: 'КазНМУ им. С. Асфендиярова, ординатура по кардиологии; курс по аритмологии', rating: 4.8, accent: 'blue', room: '206', active: false, workingHours: weekdayHours('09:00', '17:00', [1, 2, 3, 4, 5]) },
  ]
  const patients = [
    { key: 'p1', name: 'Алия Турсунова', email: 'aliya@example.test', phone: '+7 701 234 56 78', birthDate: '1993-04-18', cardNumber: 'МК-2026-0418' },
    { key: 'p2', name: 'Ерлан Сериков', email: 'erlan@example.test', phone: '+7 702 345 67 89', birthDate: '1987-10-02', cardNumber: 'МК-2026-1002' },
    { key: 'p3', name: 'Мария Волкова', email: 'maria@example.test', phone: '+7 705 456 78 90', birthDate: '1998-01-27', cardNumber: 'МК-2026-0127' },
    { key: 'p4', name: 'Тимур Алиев', email: 'timur@example.test', phone: '+7 707 567 89 01', birthDate: '1979-07-11', cardNumber: 'МК-2026-0711' },
    { key: 'p5', name: 'София Исмаилова', email: 'sofia@example.test', phone: '+7 708 678 90 12', birthDate: '2001-12-05', cardNumber: 'МК-2026-1205' },
  ]
  const services = [
    { key: 's1', name: 'Первичный приём кардиолога', category: 'Кардиология', description: 'Консультация и план обследования', price: 12000, durationMinutes: 45, specialty: 'Кардиолог' },
    { key: 's2', name: 'ЭКГ с расшифровкой', category: 'Кардиология', description: 'Электрокардиограмма и заключение врача', price: 6500, durationMinutes: 30, specialty: 'Кардиолог' },
    { key: 's3', name: 'Приём невролога', category: 'Неврология', description: 'Осмотр, консультация и рекомендации', price: 11000, durationMinutes: 45, specialty: 'Невролог' },
    { key: 's4', name: 'Приём педиатра', category: 'Педиатрия', description: 'Осмотр ребёнка и ответы на вопросы', price: 9500, durationMinutes: 40, specialty: 'Педиатр' },
    { key: 's5', name: 'Приём дерматолога', category: 'Дерматология', description: 'Консультация по вопросам здоровья кожи', price: 10000, durationMinutes: 40, specialty: 'Дерматолог' },
    { key: 's6', name: 'Приём гинеколога', category: 'Гинекология', description: 'Деликатная консультация и осмотр', price: 12000, durationMinutes: 45, specialty: 'Гинеколог' },
    { key: 's7', name: 'УЗИ органов брюшной полости', category: 'Диагностика', description: 'Исследование натощак, 4 зоны', price: 14000, durationMinutes: 40, specialty: 'Врач УЗИ' },
    { key: 's8', name: 'Общий анализ крови', category: 'Лаборатория', description: 'Забор крови и исследование 24 показателей', price: 4500, durationMinutes: 15, specialty: 'Лаборант' },
    { key: 's9', name: 'Биохимический анализ крови', category: 'Лаборатория', description: 'Базовый профиль из 12 показателей', price: 9500, durationMinutes: 15, specialty: 'Лаборант' },
    { key: 's10', name: 'Комплекс «Здоровое сердце»', category: 'Кардиология', description: 'Приём кардиолога, ЭКГ и базовые анализы', price: 24500, durationMinutes: 60, specialty: 'Кардиолог' },
  ]

  const ids = new Map<string, string>()
  const id = (key: string) => {
    let value = ids.get(key)
    if (!value) {
      value = randomUUID()
      ids.set(key, value)
    }
    return value
  }
  const serviceByKey = new Map(services.map((service) => [service.key, service]))

  // Приём «сегодня» у кардиолога d1 (09:00–23:30): ближайший получасовой слот, иначе завтра утром.
  const nowParts = zonedParts(now, timeZone)
  let todayStart = Math.max(9 * 60, Math.ceil((nowParts.minutes + 1) / 30) * 30)
  let todayOffset = 0
  if (todayStart + 45 + 30 > 23 * 60 + 30) {
    todayOffset = 1
    todayStart = 9 * 60
  }
  // Завтра в 11:30 у пациента p2 уже приём невролога (a2), поэтому запасное время — 15:00.
  const secondStart = todayOffset === 0 ? todayStart + 60 : 15 * 60

  const appointments = [
    { key: 'a1', patient: 'p1', doctor: 'd1', service: 's1', startsAt: at(2, 10), status: 'confirmed', note: 'Учащённое сердцебиение по вечерам' },
    { key: 'a2', patient: 'p2', doctor: 'd2', service: 's3', startsAt: at(1, 11, 30), status: 'requested', note: 'Головные боли после работы' },
    { key: 'a3', patient: 'p3', doctor: 'd3', service: 's4', startsAt: at(3, 9), status: 'confirmed', note: 'Плановый осмотр' },
    { key: 'a4', patient: 'p4', doctor: 'd4', service: 's5', startsAt: at(4, 14), status: 'requested', note: 'Сыпь на руках' },
    { key: 'a5', patient: 'p1', doctor: 'd1', service: 's1', startsAt: at(-18, 12), status: 'completed', note: 'Перебои в работе сердца' },
    { key: 'a6', patient: 'p1', doctor: 'd4', service: 's5', startsAt: at(-10, 15), status: 'cancelled', note: 'Консультация по уходу за кожей' },
    { key: 'a7', patient: 'p4', doctor: 'd1', service: 's1', startsAt: at(todayOffset, 0, todayStart), status: 'confirmed', note: 'Повышенное давление по утрам' },
    { key: 'a8', patient: 'p2', doctor: 'd1', service: 's2', startsAt: at(todayOffset, 0, secondStart), status: 'requested', note: 'Контрольная ЭКГ' },
    { key: 'a9', patient: 'p3', doctor: 'd1', service: 's10', startsAt: at(1, 13), status: 'confirmed', note: 'Профилактический чек-ап' },
    { key: 'a10', patient: 'p4', doctor: 'd1', service: 's2', startsAt: at(-30, 10), status: 'completed', note: 'Головокружение, скачки давления' },
    { key: 'a11', patient: 'p2', doctor: 'd2', service: 's3', startsAt: at(-7, 15), status: 'completed', note: 'Приступы головной боли' },
  ] as const

  const passwordHashes = await Promise.all(Array.from({ length: 1 + doctors.length + patients.length }, () => hashPassword(password)))
  let hashIndex = 0
  const nextHash = () => passwordHashes[hashIndex++]
  const accounts: SeededAccount[] = []

  await db.transaction(async (tx) => {
    if (options.reset) await tx.exec(`TRUNCATE ${DATA_TABLES.join(', ')} RESTART IDENTITY CASCADE`)
    else if (!(await isDatabaseEmpty(tx))) throw new SeedRefusedError('В базе уже есть данные. Перезаписать: npm run db:seed:dev -- --reset')

    await tx.query(
      `INSERT INTO clinic (name, tagline, description, founded_year, address, phone, email, working_hours) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      ['Клиника «Сана»', 'Здоровье начинается с внимания',
        'Мы создали пространство, где современная медицина встречается с человеческим отношением. Внимательно слушаем, объясняем каждый шаг и вместе находим решение.',
        2023,
        // Условные контакты для разработки, не принадлежат реальной клинике.
        'г. Алматы, ул. Тестовая, 15', '+7 727 000 00 00', 'hello@sana.test', 'Ежедневно 08:00–18:00'],
    )

    for (const doctor of doctors) {
      await tx.query(
        `INSERT INTO doctors (id, name, specialty, profession, description, experience_years, education, rating, initials, accent, active, room)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id(doctor.key), doctor.name, doctor.specialty, doctor.profession, doctor.description, doctor.experienceYears, doctor.education,
          doctor.rating, doctor.name.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase(), doctor.accent, doctor.active ?? true, doctor.room],
      )
      await replaceDoctorSchedule(tx, id(doctor.key), { workingHours: doctor.workingHours, absences: doctor.absences ?? [], scheduleOverrides: {} })
    }
    for (const patient of patients) {
      await tx.query('INSERT INTO patients (id, name, email, phone, birth_date, card_number) VALUES ($1, $2, $3, $4, $5, $6)',
        [id(patient.key), patient.name, patient.email, patient.phone, patient.birthDate, patient.cardNumber])
    }
    for (const service of services) {
      await tx.query(
        'INSERT INTO services (id, name, category, description, price, duration_minutes, specialty) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id(service.key), service.name, service.category, service.description, service.price, service.durationMinutes, service.specialty],
      )
    }

    const addAccount = async (email: string, role: SeededAccount['role'], name: string, link: { patient?: string; doctor?: string }) => {
      const [user] = await tx.query<{ id: string }>(
        'INSERT INTO users (email, name, role, password_hash, patient_id, doctor_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [email, name, role, nextHash(), link.patient ? id(link.patient) : null, link.doctor ? id(link.doctor) : null],
      )
      accounts.push({ email, role, name })
      return user.id
    }
    await addAccount('admin@sana.test', 'admin', 'Администратор клиники', {})
    const userByPatient = new Map<string, string>()
    for (const [index, doctor] of doctors.entries()) {
      await addAccount(index === 0 ? 'doctor@sana.test' : `doctor${index + 1}@sana.test`, 'doctor', doctor.name, { doctor: doctor.key })
    }
    for (const [index, patient] of patients.entries()) {
      userByPatient.set(patient.key, await addAccount(index === 0 ? 'patient@sana.test' : `patient${index + 1}@sana.test`, 'patient', patient.name, { patient: patient.key }))
    }

    for (const [index, appointment] of appointments.entries()) {
      const service = serviceByKey.get(appointment.service)!
      const endsAt = new Date(appointment.startsAt.getTime() + service.durationMinutes * 60_000)
      await tx.query(
        `INSERT INTO appointments (id, ticket_number, patient_id, doctor_id, service_id, service_name, price, starts_at, ends_at, status, note, confirmed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id(appointment.key), `Т-${101 + index}`, id(appointment.patient), id(appointment.doctor), id(appointment.service), service.name,
          service.price, appointment.startsAt, endsAt, appointment.status, appointment.note,
          appointment.status === 'requested' ? null : new Date(appointment.startsAt.getTime() - 86_400_000)],
      )
      await tx.query(
        `INSERT INTO appointment_events (appointment_id, type, actor_role, actor_user_id, at, next)
         VALUES ($1, 'created', 'patient', $2, $3, $4)`,
        [id(appointment.key), userByPatient.get(appointment.patient), new Date(appointment.startsAt.getTime() - 3 * 86_400_000),
          JSON.stringify({ status: 'requested', startsAt: appointment.startsAt.toISOString(), doctorId: id(appointment.doctor) })],
      )
    }
    // Талоны из сида заняли Т-101…Т-111; новые записи продолжат нумерацию.
    await tx.query("SELECT setval('appointment_ticket_seq', $1)", [100 + appointments.length])

    const conclusions = [
      { patient: 'p1', doctor: 'd1', appointment: 'a5', createdAt: at(-18, 13), diagnosis: 'Функциональная тахикардия', recommendations: 'Контроль пульса, режим сна, повторная консультация через месяц.' },
      { patient: 'p2', doctor: 'd2', appointment: 'a11', createdAt: at(-7, 16), diagnosis: 'Мигрень без ауры', recommendations: 'Дневник головной боли, соблюдение режима сна.' },
      { patient: 'p4', doctor: 'd1', appointment: 'a10', createdAt: at(-30, 11), diagnosis: 'Артериальная гипертензия 1 степени', recommendations: 'Измерять давление утром и вечером, ограничить соль, повторный приём через месяц.' },
    ]
    for (const conclusion of conclusions) {
      await tx.query(
        'INSERT INTO medical_conclusions (patient_id, doctor_id, appointment_id, created_at, diagnosis, recommendations) VALUES ($1, $2, $3, $4, $5, $6)',
        [id(conclusion.patient), id(conclusion.doctor), id(conclusion.appointment), conclusion.createdAt, conclusion.diagnosis, conclusion.recommendations],
      )
    }

    const labTests = [
      { patient: 'p1', doctor: 'd1', name: 'Общий анализ крови', orderedAt: at(-4, 9), resultAt: at(-3, 12), status: 'ready', result: 'Снижен гемоглобин, повышена СОЭ', indicators: [
        { name: 'Гемоглобин', value: 112, unit: 'г/л', min: 120, max: 160 },
        { name: 'Лейкоциты', value: 6.2, unit: '×10⁹/л', min: 4, max: 9 },
        { name: 'Тромбоциты', value: 250, unit: '×10⁹/л', min: 150, max: 400 },
        { name: 'СОЭ', value: 18, unit: 'мм/ч', min: 2, max: 15 },
      ] },
      { patient: 'p1', doctor: 'd1', name: 'Биохимический анализ крови', orderedAt: at(-4, 9), resultAt: at(-2, 14), status: 'ready', result: 'Повышен общий холестерин', indicators: [
        { name: 'Холестерин общий', value: 6.4, unit: 'ммоль/л', min: 3, max: 5.2 },
        { name: 'Глюкоза', value: 5.1, unit: 'ммоль/л', min: 3.9, max: 6.1 },
        { name: 'АЛТ', value: 24, unit: 'Ед/л', min: 0, max: 41 },
      ] },
      { patient: 'p1', doctor: 'd1', name: 'Витамин D', orderedAt: at(-1, 9), status: 'in-progress' },
      { patient: 'p2', doctor: 'd2', name: 'Ферритин', orderedAt: at(-1, 10), status: 'in-progress' },
      { patient: 'p3', doctor: 'd3', name: 'Витамин D', orderedAt: at(-2, 11), status: 'ordered' },
    ]
    for (const test of labTests) {
      await tx.query(
        'INSERT INTO lab_tests (patient_id, doctor_id, name, ordered_at, result_at, status, result, indicators) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [id(test.patient), id(test.doctor), test.name, test.orderedAt, test.resultAt ?? null, test.status, test.result ?? null, JSON.stringify(test.indicators ?? [])],
      )
    }

    await tx.query(
      `INSERT INTO call_requests (name, phone, preferred_time, status, created_at) VALUES
         ('Дана', '+7 701 000 00 01', 'После 18:00', 'new', $1),
         ('Арман', '+7 702 000 00 02', 'Утром', 'contacted', $2)`,
      [at(-1, 15), at(-2, 10)],
    )
  })

  return accounts
}
