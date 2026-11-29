/** Условия WHERE с позиционными параметрами: значения никогда не склеиваются в текст SQL. */
export class Conditions {
  readonly params: unknown[] = []
  private readonly clauses: string[] = []

  /** Регистрирует значение и возвращает его плейсхолдер `$n`. */
  param(value: unknown): string {
    this.params.push(value)
    return `$${this.params.length}`
  }

  add(clause: string): this {
    this.clauses.push(clause)
    return this
  }

  get where(): string {
    return this.clauses.length ? `WHERE ${this.clauses.join(' AND ')}` : ''
  }
}

/** timestamptz из базы → ISO-строка; `null` → `undefined`. */
export const iso = (value: Date | string | null | undefined): string | undefined =>
  value === null || value === undefined ? undefined : new Date(value).toISOString()

/** Убирает поля со значением `undefined`/`null`: в контракте фронтенда необязательные поля просто отсутствуют. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null)) as T
}

export const UUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
const UUID_RE = new RegExp(UUID_PATTERN)
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID_RE.test(value)
