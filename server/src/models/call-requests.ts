import type { Queryable } from '../db/client.js'
import { compact, iso } from './sql.js'

export type CallRequestStatus = 'new' | 'contacted'

export interface CallRequest {
  id: string
  name: string
  phone: string
  preferredTime?: string
  createdAt: string
  status: CallRequestStatus
}

interface CallRequestRow {
  id: string
  name: string
  phone: string
  preferred_time: string | null
  created_at: Date
  status: CallRequestStatus
}

const COLUMNS = 'id, name, phone, preferred_time, created_at, status'

const toCallRequest = (row: CallRequestRow): CallRequest => compact({
  id: row.id,
  name: row.name,
  phone: row.phone,
  preferredTime: row.preferred_time ?? undefined,
  createdAt: iso(row.created_at)!,
  status: row.status,
})

export async function listCallRequests(q: Queryable): Promise<CallRequest[]> {
  return (await q.query<CallRequestRow>(`SELECT ${COLUMNS} FROM call_requests ORDER BY created_at DESC, id`)).map(toCallRequest)
}

export async function insertCallRequest(q: Queryable, input: { name: string; phone: string; preferredTime?: string }): Promise<CallRequest> {
  const [row] = await q.query<CallRequestRow>(
    `INSERT INTO call_requests (name, phone, preferred_time) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
    [input.name, input.phone, input.preferredTime ?? null],
  )
  return toCallRequest(row)
}

export async function updateCallRequestStatus(q: Queryable, id: string, status: CallRequestStatus): Promise<CallRequest | null> {
  const [row] = await q.query<CallRequestRow>(`UPDATE call_requests SET status = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [id, status])
  return row ? toCallRequest(row) : null
}
