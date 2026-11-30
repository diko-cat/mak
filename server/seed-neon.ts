/**
 * Кастомный сид для Neon/production: обходит проверку localhost.
 * Запуск: npx tsx seed-neon.ts
 */
import { randomUUID, createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const { Pool } = pg

// ─── Config ──────────────────────────────────────────────────────────────────
const DATABASE_URL = process.env.DATABASE_URL
const TIME_ZONE    = process.env.CLINIC_TIMEZONE ?? 'Asia/Almaty'
const PASSWORD = process.env.DEV_SEED_PASSWORD

if (!DATABASE_URL) throw new Error('Задайте DATABASE_URL в окружении; реквизиты базы нельзя хранить в исходном коде.')
if (!PASSWORD) throw new Error('Задайте DEV_SEED_PASSWORD в окружении перед запуском сида.')

const pool = new Pool({ connectionString: DATABASE_URL, max: 5 })
const query = async (sql: string, params: unknown[] = []) => {
  const { rows } = await pool.query(sql, params as never[])
  return rows as Record<string, unknown>[]
}

// ─── Migrations ───────────────────────────────────────────────────────────────
const __dir = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = join(__dir, 'migrations')

async function runMigrations() {
  await query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    text PRIMARY KEY,
    name       text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`)
  const files = (await readdir(MIGRATIONS_DIR))
    .filter(f => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
  for (const file of files) {
    const version = file.slice(0, 4)
    const sql = await readFile(join(MIGRATIONS_DIR, file), 'utf8')
    const done = await query('SELECT 1 FROM schema_migrations WHERE version = $1', [version])
    if (done.length) { console.log(`  skip ${file}`); continue }
    await query(sql)
    await query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [version, file])
    console.log(`  applied ${file}`)
  }
}

// ─── Password hashing (scrypt) ────────────────────────────────────────────────
import { scrypt, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
const scryptAsync = promisify(scrypt)

async function hashPassword(password: string): Promise<string> {
  const N = 16384, r = 8, p = 1, keyLen = 32
  const salt = randomBytes(16).toString('hex')
  const hash = (await scryptAsync(password, salt, keyLen, { N, r, p })) as Buffer
  return `scrypt$${N}$${r}$${p}$${salt}$${hash.toString('hex')}`
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function todayInTZ(tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
}
function addDays(dateStr: string, n: number) {
  const d = new Date(dateStr + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
function atTime(dateStr: string, hour: number, minute = 0, tz: string) {
  const d = new Date(`${dateStr}T${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}:00`)
  return new Date(d.toLocaleString('en-US', { timeZone: tz }))
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log('🔗 Подключение к Neon...')
  await query('SELECT 1') // connection check
  console.log('✅ Подключено')

  console.log('\n📦 Применяем миграции...')
  await runMigrations()

  // Check if data exists
  const existing = await query("SELECT EXISTS (SELECT 1 FROM clinic) OR EXISTS (SELECT 1 FROM users) AS used")
  if (existing[0]?.used) {
    console.log('\n⚠️  В базе уже есть данные.')
    const reset = process.argv.includes('--reset')
    if (!reset) {
      console.log('Запустите с флагом --reset чтобы перезаписать: npx tsx seed-neon.ts --reset')
      process.exit(0)
    }
    console.log('🗑️  Очищаем данные...')
    const tables = [
      'presence_events', 'doctor_presence', 'appointment_events', 'lab_tests',
      'medical_conclusions', 'appointments', 'sessions', 'users', 'call_requests',
      'doctor_schedule_overrides', 'doctor_absences', 'doctor_working_hours',
      'services', 'patients', 'doctors', 'clinic',
    ]
    await query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`)
    console.log('✅ Очищено')
  }

  const today = todayInTZ(TIME_ZONE)
  const at = (dayOffset: number, hour: number, min = 0) =>
    atTime(dayOffset >= 0 ? addDays(today, dayOffset) : addDays(today, dayOffset), hour, min, TIME_ZONE)

  console.log('\n🏥 Добавляем данные клиники...')
  await query(
    `INSERT INTO clinic (name, tagline, description, address, phone, email, working_hours) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      'Клиника «Сана»',
      'Здоровье начинается с внимания',
      'Мы создали пространство, где современная медицина встречается с человеческим отношением. Внимательно слушаем, объясняем каждый шаг и вместе находим решение.',
      'г. Алматы, ул. Тестовая, 15',
      '+7 727 000 00 00',
      'hello@sana.test',
      'Ежедневно 08:00–18:00',
    ]
  )
  console.log('  ✅ Клиника добавлена')

  // ── Services ──────────────────────────────────────────────────────────────
  console.log('\n🧪 Добавляем услуги...')
  const services = [
    { name: 'Первичный приём кардиолога',      category: 'Кардиология',  description: 'Консультация и план обследования',                 price: 12000, duration: 45, specialty: 'Кардиолог'  },
    { name: 'ЭКГ с расшифровкой',              category: 'Кардиология',  description: 'Электрокардиограмма и заключение врача',            price:  6500, duration: 30, specialty: 'Кардиолог'  },
    { name: 'Приём невролога',                 category: 'Неврология',   description: 'Осмотр, консультация и рекомендации',              price: 11000, duration: 45, specialty: 'Невролог'   },
    { name: 'Приём педиатра',                  category: 'Педиатрия',    description: 'Осмотр ребёнка и ответы на вопросы',              price:  9500, duration: 40, specialty: 'Педиатр'    },
    { name: 'Приём дерматолога',               category: 'Дерматология', description: 'Консультация по вопросам здоровья кожи',           price: 10000, duration: 40, specialty: 'Дерматолог' },
    { name: 'Приём гинеколога',                category: 'Гинекология',  description: 'Деликатная консультация и осмотр',                 price: 12000, duration: 45, specialty: 'Гинеколог'  },
    { name: 'УЗИ органов брюшной полости',     category: 'Диагностика',  description: 'Исследование натощак, 4 зоны',                     price: 14000, duration: 40, specialty: 'Врач УЗИ'   },
    { name: 'Общий анализ крови',              category: 'Лаборатория',  description: 'Забор крови и исследование 24 показателей',        price:  4500, duration: 15, specialty: 'Лаборант'   },
    { name: 'Биохимический анализ крови',      category: 'Лаборатория',  description: 'Базовый профиль из 12 показателей',                price:  9500, duration: 15, specialty: 'Лаборант'   },
    { name: 'Комплекс «Здоровое сердце»',      category: 'Кардиология',  description: 'Приём кардиолога, ЭКГ и базовые анализы',         price: 24500, duration: 60, specialty: 'Кардиолог'  },
  ]
  const serviceIds: string[] = []
  for (const s of services) {
    const sid = randomUUID()
    serviceIds.push(sid)
    await query(
      'INSERT INTO services (id, name, category, description, price, duration_minutes, specialty) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [sid, s.name, s.category, s.description, s.price, s.duration, s.specialty]
    )
    console.log(`  ✅ ${s.name}`)
  }

  // ── Doctors ───────────────────────────────────────────────────────────────
  console.log('\n👨‍⚕️ Добавляем врачей...')
  const DAYS_ALL  = [0,1,2,3,4,5,6]
  const DAYS_WORK = [1,2,3,4,5]

  const doctors = [
    { name: 'Айгерим Сейтова',   specialty: 'Кардиолог',    profession: 'physician',          description: 'Профилактика и лечение заболеваний сердца. Объясняет сложное простыми словами.',        exp: 14, education: 'КазНМУ им. С. Асфендиярова, ординатура по кардиологии',      rating: 4.9, accent: 'sage',   room: '204', active: true,  days: DAYS_ALL,  start: '09:00', end: '23:30' },
    { name: 'Данияр Ахметов',    specialty: 'Невролог',      profession: 'physician',          description: 'Помогает вернуть спокойный сон, ясность и свободу движения.',                           exp: 11, education: 'Медицинский университет Астана, ординатура по неврологии',    rating: 4.9, accent: 'blue',  room: '208', active: true,  days: DAYS_ALL,  start: '09:00', end: '17:00' },
    { name: 'Жанна Ким',         specialty: 'Педиатр',       profession: 'physician',          description: 'Бережно заботится о детях и всегда находит общий язык с родителями.',                   exp: 16, education: 'КазНМУ им. С. Асфендиярова, ординатура по педиатрии',       rating: 5.0, accent: 'rose',  room: '112', active: true,  days: DAYS_ALL,  start: '08:00', end: '16:00' },
    { name: 'Марат Нурланов',    specialty: 'Дерматолог',    profession: 'physician',          description: 'Доказательный подход к здоровью кожи и её ежедневному уходу.',                          exp:  9, education: 'Медицинский университет Караганды, ординатура по дерматологии', rating: 4.8, accent: 'sand',  room: '305', active: true,  days: DAYS_ALL,  start: '10:00', end: '18:00' },
    { name: 'Алина Омарова',     specialty: 'Гинеколог',     profession: 'physician',          description: 'Деликатные консультации и внимание к каждому этапу жизни.',                             exp: 12, education: 'КазНМУ им. С. Асфендиярова, ординатура по гинекологии',       rating: 4.9, accent: 'lilac', room: '210', active: true,  days: DAYS_WORK, start: '09:00', end: '17:00' },
    { name: 'Руслан Ибраев',     specialty: 'Врач УЗИ',      profession: 'physician',          description: 'Точная диагностика и подробные ответы сразу после исследования.',                       exp: 10, education: 'Медицинский университет Семей, ординатура по лучевой диагностике', rating: 4.8, accent: 'mint', room: '118', active: true,  days: [1,2,3,4,5,6], start: '08:00', end: '14:00' },
    { name: 'Гульнара Бекова',   specialty: 'Лаборант',      profession: 'clinical-specialist', description: 'Аккуратный и почти незаметный забор анализов, результаты — в личном кабинете.',       exp:  8, education: 'Медицинский колледж Алматы, специальность «Лабораторная диагностика»', rating: 4.9, accent: 'sage', room: '101', active: true, days: DAYS_ALL,  start: '08:00', end: '12:00' },
    { name: 'Ержан Тулегенов',   specialty: 'Кардиолог',     profession: 'physician',          description: 'Кардиолог-аритмолог. Сейчас в отпуске, запись временно закрыта.',                       exp: 18, education: 'КазНМУ им. С. Асфендиярова, ординатура по аритмологии',      rating: 4.8, accent: 'blue',  room: '206', active: false, days: DAYS_WORK, start: '09:00', end: '17:00' },
  ]

  const doctorIds: string[] = []
  const dayNames = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday']

  for (const d of doctors) {
    const did = randomUUID()
    doctorIds.push(did)
    const initials = d.name.split(' ').map(p => p[0]).join('').slice(0, 2).toUpperCase()
    await query(
      `INSERT INTO doctors (id, name, specialty, profession, description, experience_years, education, rating, initials, accent, active, room)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [did, d.name, d.specialty, d.profession, d.description, d.exp, d.education, d.rating, initials, d.accent, d.active, d.room]
    )
    // Working hours: weekday=0(Sun)..6(Sat), start_time/end_time as 'HH:MM'
    for (const dayIdx of d.days) {
      await query(
        `INSERT INTO doctor_working_hours (doctor_id, weekday, start_time, end_time) VALUES ($1,$2,$3,$4)`,
        [did, dayIdx, d.start, d.end]
      )
    }
    console.log(`  ✅ ${d.name} (${d.specialty})`)
  }

  // ── Patients ──────────────────────────────────────────────────────────────
  console.log('\n👤 Добавляем пациентов...')
  const patients = [
    { name: 'Алия Турсунова',  email: 'aliya@example.test',  phone: '+7 701 234 56 78', birth: '1993-04-18', card: 'МК-2026-0418' },
    { name: 'Ерлан Сериков',   email: 'erlan@example.test',  phone: '+7 702 345 67 89', birth: '1987-10-02', card: 'МК-2026-1002' },
    { name: 'Мария Волкова',   email: 'maria@example.test',  phone: '+7 705 456 78 90', birth: '1998-01-27', card: 'МК-2026-0127' },
    { name: 'Тимур Алиев',     email: 'timur@example.test',  phone: '+7 707 567 89 01', birth: '1979-07-11', card: 'МК-2026-0711' },
    { name: 'София Исмаилова', email: 'sofia@example.test',  phone: '+7 708 678 90 12', birth: '2001-12-05', card: 'МК-2026-1205' },
  ]
  const patientIds: string[] = []
  for (const p of patients) {
    const pid = randomUUID()
    patientIds.push(pid)
    await query(
      'INSERT INTO patients (id, name, email, phone, birth_date, card_number) VALUES ($1,$2,$3,$4,$5,$6)',
      [pid, p.name, p.email, p.phone, p.birth, p.card]
    )
    console.log(`  ✅ ${p.name}`)
  }

  // ── Users / accounts ──────────────────────────────────────────────────────
  console.log('\n🔑 Создаём аккаунты...')
  console.log('  ⏳ Хешируем пароли (это займёт ~10 сек)...')

  // admin
  const adminHash = await hashPassword(PASSWORD)
  await query(
    'INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,$3,$4)',
    ['admin@sana.test', 'Администратор клиники', 'admin', adminHash]
  )
  console.log('  ✅ admin@sana.test')

  // doctors
  for (const [i, d] of doctors.entries()) {
    const email = i === 0 ? 'doctor@sana.test' : `doctor${i + 1}@sana.test`
    const hash = await hashPassword(PASSWORD)
    await query(
      'INSERT INTO users (email, name, role, password_hash, doctor_id) VALUES ($1,$2,$3,$4,$5)',
      [email, d.name, 'doctor', hash, doctorIds[i]]
    )
    console.log(`  ✅ ${email}`)
  }

  // patients
  for (const [i, p] of patients.entries()) {
    const email = i === 0 ? 'patient@sana.test' : `patient${i + 1}@sana.test`
    const hash = await hashPassword(PASSWORD)
    await query(
      'INSERT INTO users (email, name, role, password_hash, patient_id) VALUES ($1,$2,$3,$4,$5)',
      [email, p.name, 'patient', hash, patientIds[i]]
    )
    console.log(`  ✅ ${email}`)
  }

  // ── Sample appointments ───────────────────────────────────────────────────
  console.log('\n📅 Добавляем записи на приём...')
  // s0=кардиолог(45мин), s1=ЭКГ(30мин), s2=невролог(45мин), s3=педиатр(40мин), s4=дерматолог(40мин)
  const appts = [
    { p: 0, d: 0, s: 0, dayOff: 2,   h: 10,     status: 'confirmed', note: 'Учащённое сердцебиение по вечерам' },
    { p: 1, d: 1, s: 2, dayOff: 1,   h: 11, m: 30, status: 'requested', note: 'Головные боли после работы' },
    { p: 2, d: 2, s: 3, dayOff: 3,   h: 9,      status: 'confirmed', note: 'Плановый осмотр' },
    { p: 3, d: 3, s: 4, dayOff: 4,   h: 14,     status: 'requested', note: 'Сыпь на руках' },
    { p: 0, d: 0, s: 0, dayOff: -18, h: 12,     status: 'completed', note: 'Перебои в работе сердца' },
  ]
  for (const [i, a] of appts.entries()) {
    const aid = randomUUID()
    const svc = services[a.s]
    const startsAt = at(a.dayOff, a.h, (a as any).m ?? 0)
    const endsAt   = new Date(startsAt.getTime() + svc.duration * 60_000)
    const ticket   = `Т-${101 + i}`
    await query(
      `INSERT INTO appointments (id, ticket_number, patient_id, doctor_id, service_id, service_name, price, starts_at, ends_at, status, note, confirmed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [aid, ticket, patientIds[a.p], doctorIds[a.d], serviceIds[a.s], svc.name, svc.price,
       startsAt, endsAt, a.status, a.note,
       a.status === 'requested' ? null : new Date(startsAt.getTime() - 86_400_000)]
    )
    console.log(`  ✅ ${ticket}: ${patients[a.p].name} → ${doctors[a.d].name}`)
  }
  await query("SELECT setval('appointment_ticket_seq', 105)")

  // ── Sample call requests ──────────────────────────────────────────────────
  console.log('\n📞 Добавляем заявки на обратный звонок...')
  await query(
    `INSERT INTO call_requests (name, phone, preferred_time, status, created_at) VALUES
       ('Дана', '+7 701 000 00 01', 'После 18:00', 'new',       $1),
       ('Арман', '+7 702 000 00 02', 'Утром',       'contacted', $2)`,
    [at(-1, 15), at(-2, 10)]
  )
  console.log('  ✅ 2 заявки добавлены')

  console.log('\n🎉 Готово! База данных заполнена.')
  console.log('\n📋 Аккаунты для входа:')
  console.log('  Пароль всех аккаунтов:', PASSWORD)
  console.log('  admin@sana.test    — Администратор')
  console.log('  doctor@sana.test   — Айгерим Сейтова (Кардиолог)')
  console.log('  doctor2@sana.test  — Данияр Ахметов (Невролог)')
  console.log('  doctor3@sana.test  — Жанна Ким (Педиатр)')
  console.log('  patient@sana.test  — Алия Турсунова')
  console.log('  patient2@sana.test — Ерлан Сериков')
  console.log('  ...и другие (до doctor8, patient5)')
}

main()
  .catch(e => { console.error('❌ Ошибка:', e.message); process.exit(1) })
  .finally(() => pool.end())
