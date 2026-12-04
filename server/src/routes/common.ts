import type { Config } from '../config.js'
import type { Db } from '../db/client.js'
import type { ChatStreamer } from '../chat/streamer.js'
import { UUID_PATTERN } from '../models/sql.js'

export interface RouteDeps {
  db: Db
  config: Config
  /** Источник ответов онлайн-помощника; нет — чат недоступен. */
  chat?: ChatStreamer
}

/** `/:id` должен быть uuid: иначе 400 до обращения к базе. */
export const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', pattern: UUID_PATTERN } },
} as const

export const uuid = { type: 'string', pattern: UUID_PATTERN } as const
export const isoDateTime = { type: 'string', format: 'date-time' } as const

export type IdParams = { id: string }

/** Пустые строки из форм хранятся как NULL. */
export const nullIfBlank = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}
