/**
 * Время клиники. В базе моменты хранятся в UTC (timestamptz), а рабочие часы и даты —
 * в часовом поясе клиники (`CLINIC_TIMEZONE`), чтобы расписание не зависело от браузера.
 */

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let value = formatters.get(timeZone)
  if (!value) {
    value = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hourCycle: 'h23',
    })
    formatters.set(timeZone, value)
  }
  return value
}

export interface ZonedParts {
  /** YYYY-MM-DD */
  dateKey: string
  /** 0 — воскресенье … 6 — суббота, как `Date.getDay()`. */
  weekday: number
  /** Минуты от начала дня. */
  minutes: number
}

function rawParts(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map((part) => [part.type, part.value]))
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour), minute: Number(parts.minute), second: Number(parts.second),
  }
}

const pad = (value: number) => String(value).padStart(2, '0')

export function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const { year, month, day, hour, minute } = rawParts(instant, timeZone)
  return {
    dateKey: `${year}-${pad(month)}-${pad(day)}`,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    minutes: hour * 60 + minute,
  }
}

/** Смещение зоны от UTC в миллисекундах в момент `instant`. */
function offsetAt(instant: number, timeZone: string): number {
  const { year, month, day, hour, minute, second } = rawParts(new Date(instant), timeZone)
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(instant / 1000) * 1000
}

/** Местные дата и время клиники → момент UTC. */
export function zonedToUtc(dateKey: string, minutes: number, timeZone: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number)
  const guess = Date.UTC(year, month - 1, day, 0, minutes)
  const first = guess - offsetAt(guess, timeZone)
  // Повторная проверка нужна около перехода на летнее время.
  return new Date(guess - offsetAt(first, timeZone))
}

export const todayKey = (timeZone: string, now = new Date()): string => zonedParts(now, timeZone).dateKey

export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + days))
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export const isValidTime = (time: unknown): time is string => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)

export const toMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number)
  return hours * 60 + minutes
}
