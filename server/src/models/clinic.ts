import type { Queryable } from '../db/client.js'
import { compact } from './sql.js'

export interface Clinic {
  id: string
  name: string
  tagline: string
  description: string
  foundedYear?: number
  address: string
  phone: string
  email: string
  workingHours: string
}

export async function getClinic(q: Queryable): Promise<Clinic | null> {
  const [row] = await q.query<{
    id: string; name: string; tagline: string; description: string; founded_year: number | null
    address: string; phone: string; email: string; working_hours: string
  }>('SELECT id, name, tagline, description, founded_year, address, phone, email, working_hours FROM clinic LIMIT 1')
  if (!row) return null
  return compact({
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    description: row.description,
    foundedYear: row.founded_year ?? undefined,
    address: row.address,
    phone: row.phone,
    email: row.email,
    workingHours: row.working_hours,
  })
}
