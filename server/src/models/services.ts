import type { Queryable } from '../db/client.js'
import { compact } from './sql.js'

export interface Service {
  id: string
  name: string
  category: string
  description: string
  price: number
  durationMinutes: number
  specialty?: string
  active: boolean
}

export type ServiceFields = Omit<Service, 'id' | 'specialty'> & { specialty: string | null }

interface ServiceRow {
  id: string
  name: string
  category: string
  description: string
  price: number
  duration_minutes: number
  specialty: string | null
  active: boolean
}

const COLUMNS = 'id, name, category, description, price, duration_minutes, specialty, active'

const toService = (row: ServiceRow): Service => compact({
  id: row.id,
  name: row.name,
  category: row.category,
  description: row.description,
  price: row.price,
  durationMinutes: row.duration_minutes,
  specialty: row.specialty ?? undefined,
  active: row.active,
})

export async function listServices(q: Queryable): Promise<Service[]> {
  return (await q.query<ServiceRow>(`SELECT ${COLUMNS} FROM services ORDER BY category, name`)).map(toService)
}

export async function getService(q: Queryable, id: string): Promise<Service | null> {
  const [row] = await q.query<ServiceRow>(`SELECT ${COLUMNS} FROM services WHERE id = $1`, [id])
  return row ? toService(row) : null
}

export async function insertService(q: Queryable, fields: ServiceFields): Promise<Service> {
  const [row] = await q.query<ServiceRow>(
    `INSERT INTO services (name, category, description, price, duration_minutes, specialty, active)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
    [fields.name, fields.category, fields.description, fields.price, fields.durationMinutes, fields.specialty, fields.active],
  )
  return toService(row)
}

export async function updateServiceRow(q: Queryable, id: string, fields: ServiceFields): Promise<Service> {
  const [row] = await q.query<ServiceRow>(
    `UPDATE services SET name = $2, category = $3, description = $4, price = $5, duration_minutes = $6, specialty = $7, active = $8
      WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, fields.name, fields.category, fields.description, fields.price, fields.durationMinutes, fields.specialty, fields.active],
  )
  return toService(row)
}

/** Услуга из истории записей уходит в архив, неиспользованная — удаляется. */
export async function deleteOrArchiveService(q: Queryable, id: string): Promise<'deleted' | 'archived'> {
  const [row] = await q.query<{ used: boolean }>('SELECT EXISTS (SELECT 1 FROM appointments WHERE service_id = $1) AS used', [id])
  if (row.used) {
    await q.query('UPDATE services SET active = false WHERE id = $1', [id])
    return 'archived'
  }
  await q.query('DELETE FROM services WHERE id = $1', [id])
  return 'deleted'
}
