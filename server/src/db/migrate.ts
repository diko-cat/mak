import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Db } from './client.js'

/** `server/migrations`: на два уровня выше и из `src/db`, и из `dist/db`. */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url))

const MIGRATION_FILE = /^(\d{4})_[a-z0-9_]+\.sql$/

/**
 * Применяет новые файлы `NNNN_name.sql` по порядку, каждый в своей транзакции.
 * Advisory-lock не даёт двум процессам применить одну миграцию одновременно.
 * Уже применённые миграции не меняют: исправления — только новым файлом.
 */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    text PRIMARY KEY,
    name       text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`)
  const files = (await readdir(dir)).filter((file) => MIGRATION_FILE.test(file)).sort()
  const applied: string[] = []
  for (const file of files) {
    const version = file.slice(0, 4)
    const sql = await readFile(join(dir, file), 'utf8')
    const ran = await db.transaction(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('mak-clinic:migrations'))")
      const done = await tx.query('SELECT 1 FROM schema_migrations WHERE version = $1', [version])
      if (done.length) return false
      await tx.exec(sql)
      await tx.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [version, file])
      return true
    })
    if (ran) applied.push(file)
  }
  return applied
}
