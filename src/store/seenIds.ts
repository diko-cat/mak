/**
 * Пометки «просмотрено» для значков «новое» в кабинете пациента.
 * Хранятся только в памяти вкладки и очищаются при выходе из аккаунта.
 */
const seenByPatient = new Map<string, Set<string>>()
const keyFor = (patientId: string, category: string) => `${patientId}.${category}`

export function readSeenIds(patientId: string, category: string): Set<string> {
  return new Set(seenByPatient.get(keyFor(patientId, category)) ?? [])
}

export function markSeenIds(patientId: string, category: string, ids: string[]): void {
  if (ids.length === 0) return
  const key = keyFor(patientId, category)
  const seen = seenByPatient.get(key) ?? new Set<string>()
  ids.forEach((id) => seen.add(id))
  seenByPatient.set(key, seen)
}

export function clearSeenIds(): void {
  seenByPatient.clear()
}
