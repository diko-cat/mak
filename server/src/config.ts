import { existsSync } from 'node:fs'

export type AppEnv = 'development' | 'test' | 'production'

export interface Config {
  env: AppEnv
  host: string
  port: number
  /** `postgres://…` или `pglite:<папка>` / `pglite:memory` (только не в production). */
  databaseUrl: string
  /** IANA-зона клиники, например `Asia/Almaty`. */
  clinicTimeZone: string
  sessionCookieName: string
  sessionCookieSecure: boolean
  trustProxy: boolean
  logLevel: string
  /** Применять миграции при старте сервера. В production миграции запускаются отдельной командой. */
  migrateOnStart: boolean
  /** Ключ сервиса ИИ для онлайн-помощника. Нет ключа — чат отвечает 503. */
  chatApiKey: string | null
  /** OpenAI-совместимый адрес сервиса ИИ. По умолчанию Gemini (есть бесплатный тариф). */
  chatApiUrl: string
  /** Модель онлайн-помощника. */
  chatModel: string
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

/** Подхватывает `server/.env` вне production. Уже заданные переменные окружения не перезаписываются. */
export function loadDotEnv(path = '.env'): void {
  if (process.env.NODE_ENV === 'production') return
  if (existsSync(path)) process.loadEnvFile(path)
}

const bool = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value === '') return fallback
  if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true
  if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false
  throw new ConfigError(`Ожидалось true/false, получено «${value}».`)
}

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const rawEnv = source.NODE_ENV ?? 'development'
  if (rawEnv !== 'development' && rawEnv !== 'test' && rawEnv !== 'production') {
    throw new ConfigError('NODE_ENV должен быть development, test или production.')
  }
  const env: AppEnv = rawEnv
  const production = env === 'production'

  // Vercel Neon integration exposes POSTGRES_URL (pooled) and, depending on
  // setup, POSTGRES_URL_NON_POOLING. Keep DATABASE_URL as the preferred name
  // for local setups and existing deployments.
  const databaseUrl = source.DATABASE_URL?.trim()
    || source.POSTGRES_URL?.trim()
    || source.POSTGRES_URL_NON_POOLING?.trim()
    || (production ? '' : env === 'test' ? 'pglite:memory' : 'pglite:.data/dev')
  if (!databaseUrl) throw new ConfigError('Задайте DATABASE_URL или POSTGRES_URL (postgres://…).')
  const isPostgres = /^postgres(ql)?:\/\//.test(databaseUrl)
  if (!isPostgres && !databaseUrl.startsWith('pglite:')) throw new ConfigError('DATABASE_URL должен начинаться с postgres:// или pglite:.')
  if (production && !isPostgres) throw new ConfigError('В production нужен настоящий PostgreSQL: pglite запрещён.')

  const port = Number(source.PORT ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError('PORT должен быть числом от 1 до 65535.')

  const clinicTimeZone = source.CLINIC_TIMEZONE?.trim() || 'Asia/Almaty'
  if (!isValidTimeZone(clinicTimeZone)) throw new ConfigError(`Неизвестный часовой пояс CLINIC_TIMEZONE: ${clinicTimeZone}.`)

  const sessionCookieName = source.SESSION_COOKIE_NAME?.trim() || 'sana_session'
  if (!/^[A-Za-z0-9_-]+$/.test(sessionCookieName)) throw new ConfigError('SESSION_COOKIE_NAME: только латиница, цифры, _ и -.')

  return {
    env,
    host: source.HOST?.trim() || (production ? '0.0.0.0' : '127.0.0.1'),
    port,
    databaseUrl,
    clinicTimeZone,
    sessionCookieName,
    // В production cookie сессии всегда только по https.
    sessionCookieSecure: production ? true : bool(source.SESSION_COOKIE_SECURE, false),
    trustProxy: bool(source.TRUST_PROXY, false),
    logLevel: source.LOG_LEVEL?.trim() || (env === 'test' ? 'silent' : 'info'),
    migrateOnStart: bool(source.MIGRATE_ON_START, !production),
    chatApiKey: source.CHAT_API_KEY?.trim() || null,
    chatApiUrl: source.CHAT_API_URL?.trim() || 'https://generativelanguage.googleapis.com/v1beta/openai',
    chatModel: source.CHAT_MODEL?.trim() || 'gemini-3.5-flash-lite',
  }
}
