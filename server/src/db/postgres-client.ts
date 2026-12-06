import pg from 'pg'
import type { Db, Queryable } from './client.js'

const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082 } as const

// DATE remains YYYY-MM-DD; NUMERIC and BIGINT are returned as numbers.
pg.types.setTypeParser(OID.DATE, (value) => value)
pg.types.setTypeParser(OID.NUMERIC, (value) => Number(value))
pg.types.setTypeParser(OID.INT8, (value) => Number(value))

export function createPostgresDb(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    max: process.env.VERCEL ? 1 : 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    query_timeout: 15_000,
    statement_timeout: 10_000,
  })
  const wrap = (client: pg.Pool | pg.PoolClient): Queryable => ({
    async query<T>(sql: string, params: unknown[] = []) {
      const result = await client.query(sql, params)
      return result.rows as T[]
    },
    async exec(sql: string) {
      await client.query(sql)
    },
  })
  return {
    kind: 'postgres',
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await fn(wrap(client))
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}
