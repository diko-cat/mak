import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Db } from '../db/client.js'
import { hasPermission, roleLabels, type Permission, type Role } from '../auth/permissions.js'
import { forbidden, unauthorized } from './errors.js'

/** Пользователь текущей сессии. Та же форма, что `User` во фронтенде. */
export interface SessionUser {
  id: string
  name: string
  email: string
  role: Role
  patientId?: string
  doctorId?: string
}

declare module 'fastify' {
  interface FastifyRequest {
    /** `null` — запрос без действующей сессии. */
    user: SessionUser | null
  }
}

/** В базе хранится только SHA-256 токена из cookie: утечка таблицы sessions не даёт войти. */
export const hashSessionToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex')

interface SessionRow {
  id: string
  name: string
  email: string
  role: Role
  patient_id: string | null
  doctor_id: string | null
}

/**
 * Читает cookie сессии и кладёт пользователя в `request.user`.
 * Выдачу и отзыв сессий (вход, выход, продление) делает модуль авторизации — см. docs/backend.md.
 */
export function registerSessionContext(app: FastifyInstance, db: Db, cookieName: string): void {
  app.decorateRequest('user', null)
  app.addHook('onRequest', async (request) => {
    request.user = null
    const token = request.cookies[cookieName]
    if (!token || token.length > 200) return
    const [row] = await db.query<SessionRow>(
      `SELECT u.id, u.name, u.email, u.role, u.patient_id, u.doctor_id
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
      [hashSessionToken(token)],
    )
    if (!row) return
    request.user = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      ...(row.patient_id ? { patientId: row.patient_id } : {}),
      ...(row.doctor_id ? { doctorId: row.doctor_id } : {}),
    }
  })
}

export function requireUser(request: FastifyRequest): SessionUser {
  if (!request.user) throw unauthorized()
  return request.user
}

export function requirePermission(request: FastifyRequest, permission: Permission): SessionUser {
  const user = requireUser(request)
  if (!hasPermission(user, permission)) throw forbidden(`Роль «${roleLabels[user.role]}» не может выполнить это действие.`)
  return user
}

export const isStaff = (user: SessionUser | null): boolean => user?.role === 'admin' || user?.role === 'doctor'
