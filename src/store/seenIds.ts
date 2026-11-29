/**
 * Пометки «просмотрено» для значков «новое» в кабинете пациента.
 * Это состояние интерфейса, а не данные клиники.
 */
const SEEN_KEY_PREFIX = 'sana-clinic.seen.'
const keyFor = (patientId: string, category: string) => `${SEEN_KEY_PREFIX}${patientId}.${category}`

function parseIds(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function readSeenIds(patientId: string, category: string): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    return new Set(parseIds(window.localStorage.getItem(keyFor(patientId, category))))
  } catch {
    return new Set()
  }
}

export function markSeenIds(patientId: string, category: string, ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return
  try {
    const seen = readSeenIds(patientId, category)
    ids.forEach((id) => seen.add(id))
    window.localStorage.setItem(keyFor(patientId, category), JSON.stringify([...seen]))
  } catch {
    // Кабинет остаётся рабочим, даже если хранилище браузера недоступно.
  }
}
