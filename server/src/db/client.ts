import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createPostgresDb } from './postgres-client.js'

/** Минимальный интерфейс запросов: одинаков для пула PostgreSQL, транзакции и PGlite. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
  /** Несколько SQL-команд без параметров (миграции). */
  exec(sql: string): Promise<void>
}

export interface Db extends Queryable {
  readonly kind: 'postgres' | 'pglite'
  /** Выполняет `fn` в одной транзакции: COMMIT при успехе, ROLLBACK при ошибке. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/**
 * Встроенный PostgreSQL (WASM) для локальной разработки и тестов без установки сервера.
 * Пакет `@electric-sql/pglite` — devDependency и грузится только здесь.
 */
async function pgliteDb(location: string): Promise<Db> {
  const { PGlite, types } = await import('@electric-sql/pglite')
  const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist')
  const inMemory = location === '' || location === 'memory'
  let dataDir: string | undefined
  if (!inMemory) {
    dataDir = resolve(location)
    mkdirSync(dataDir, { recursive: true })
  }
  const db = await PGlite.create({
    dataDir,
    extensions: { btree_gist },
    parsers: {
      [types.DATE]: (value: string) => value,
      [types.NUMERIC]: (value: string) => Number(value),
      [types.INT8]: (value: string) => Number(value),
    },
  })
  const wrap = (client: { query: typeof db.query; exec: typeof db.exec }): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await client.query<T>(sql, params)
      return result.rows
    },
    async exec(sql: string) {
      await client.exec(sql)
    },
  })
  return {
    kind: 'pglite',
    ...wrap(db),
    transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  }
}

export async function createDb(databaseUrl: string): Promise<Db> {
  if (databaseUrl.startsWith('pglite:')) return pgliteDb(databaseUrl.slice('pglite:'.length).replace(/^\/\//, ''))
  return createPostgresDb(databaseUrl)
}

/** Хост из `postgres://` URL или `null` для PGlite. */
export function databaseHost(databaseUrl: string): string | null {
  if (databaseUrl.startsWith('pglite:')) return null
  try {
    return new URL(databaseUrl).hostname
  } catch {
    return ''
  }
}
