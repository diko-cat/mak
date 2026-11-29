import { badRequest } from '../http/errors.js'
import { isDateKey, isValidTime, toMinutes, zonedParts } from './time.js'

export const SLOT_STEP_MINUTES = 30
export const ABSENCE_REASONS = ['Отпуск', 'Больничный', 'Обучение', 'Другое'] as const
export type AbsenceReason = (typeof ABSENCE_REASONS)[number]

export interface WorkingInterval { start: string; end: string }
/** Ключ — день недели как в `Date.getDay()`; `null` — выходной. */
export type WorkingHours = Record<number, WorkingInterval | null>
export interface DoctorAbsence { from: string; to: string; reason: AbsenceReason }
export type ScheduleOverrides = Record<string, WorkingInterval | null>

export interface DoctorSchedule {
  active: boolean
  workingHours: WorkingHours
  absences: DoctorAbsence[]
  scheduleOverrides: ScheduleOverrides
}

const WEEKDAY_NAMES: Record<number, string> = { 0: 'Вс', 1: 'Пн', 2: 'Вт', 3: 'Ср', 4: 'Чт', 5: 'Пт', 6: 'Сб' }
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

export function weekdayHours(start: string, end: string, days: readonly number[]): WorkingHours {
  return Object.fromEntries(WEEK_ORDER.map((day) => [day, days.includes(day) ? { start, end } : null])) as WorkingHours
}

/** График нового врача, пока администратор не настроил свой: ежедневно 09:00–17:00 (как в демо). */
export const defaultWorkingHours = (): WorkingHours => weekdayHours('09:00', '17:00', WEEK_ORDER)

/** Рабочий интервал врача на дату клиники или `null`, если день нерабочий. */
export function intervalFor(schedule: Omit<DoctorSchedule, 'active'>, dateKey: string): WorkingInterval | null {
  if (schedule.absences.some(({ from, to }) => dateKey >= from && dateKey <= to)) return null
  if (Object.prototype.hasOwnProperty.call(schedule.scheduleOverrides, dateKey)) return schedule.scheduleOverrides[dateKey] ?? null
  const [year, month, day] = dateKey.split('-').map(Number)
  return schedule.workingHours[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? null
}

/** Укладывается ли приём [startsAt; startsAt + duration) в рабочее время врача (в часовом поясе клиники). */
export function fitsWorkingHours(schedule: DoctorSchedule, startsAt: Date, durationMinutes: number, timeZone: string): boolean {
  if (!schedule.active) return false
  const { dateKey, minutes } = zonedParts(startsAt, timeZone)
  const interval = intervalFor(schedule, dateKey)
  if (!interval) return false
  return minutes >= toMinutes(interval.start) && minutes + durationMinutes <= toMinutes(interval.end)
}

const isInterval = (value: unknown): value is WorkingInterval =>
  Boolean(value) && typeof value === 'object' && isValidTime((value as WorkingInterval).start) && isValidTime((value as WorkingInterval).end)

/**
 * Проверяет и нормализует график из запроса. Тексты ошибок те же, что в демо-API,
 * чтобы экраны показывали их без изменений.
 */
export function parseSchedule(input: {
  workingHours?: unknown
  absences?: unknown
  scheduleOverrides?: unknown
}): Omit<DoctorSchedule, 'active'> {
  const rawHours = (input.workingHours ?? {}) as Record<string, unknown>
  if (typeof rawHours !== 'object' || Array.isArray(rawHours)) throw badRequest('Проверьте рабочие часы.')
  const workingHours: WorkingHours = {}
  for (const day of WEEK_ORDER) {
    const interval = rawHours[String(day)]
    if (interval === null || interval === undefined) {
      workingHours[day] = null
      continue
    }
    if (!isInterval(interval)) throw badRequest('Время укажите в формате ЧЧ:ММ.')
    if (toMinutes(interval.end) - toMinutes(interval.start) < SLOT_STEP_MINUTES) {
      throw badRequest(`Конец раньше начала или интервал короче 30 минут: ${WEEKDAY_NAMES[day]}.`)
    }
    workingHours[day] = { start: interval.start, end: interval.end }
  }

  const rawAbsences = input.absences ?? []
  if (!Array.isArray(rawAbsences)) throw badRequest('Проверьте даты отсутствия.')
  const absences: DoctorAbsence[] = rawAbsences.map((absence: Partial<DoctorAbsence>) => {
    if (!absence || !isDateKey(absence.from) || !isDateKey(absence.to)) throw badRequest('Проверьте даты отсутствия.')
    if (absence.to < absence.from) throw badRequest('Дата «по» не может быть раньше даты «с».', 'INVALID_ABSENCE_RANGE')
    const reason = ABSENCE_REASONS.includes(absence.reason as AbsenceReason) ? absence.reason as AbsenceReason : 'Другое'
    return { from: absence.from, to: absence.to, reason }
  }).sort((left, right) => left.from.localeCompare(right.from))

  const rawOverrides = (input.scheduleOverrides ?? {}) as Record<string, unknown>
  if (typeof rawOverrides !== 'object' || Array.isArray(rawOverrides)) throw badRequest('Проверьте даты исключений расписания.')
  const scheduleOverrides: ScheduleOverrides = {}
  for (const [date, interval] of Object.entries(rawOverrides)) {
    if (!isDateKey(date)) throw badRequest('Проверьте даты исключений расписания.')
    if (interval === null) {
      scheduleOverrides[date] = null
      continue
    }
    if (!isInterval(interval) || toMinutes(interval.end) - toMinutes(interval.start) < SLOT_STEP_MINUTES) {
      throw badRequest(`Проверьте часы работы на ${date}.`, 'INVALID_WORKING_HOURS')
    }
    scheduleOverrides[date] = { start: interval.start, end: interval.end }
  }
  return { workingHours, absences, scheduleOverrides }
}
