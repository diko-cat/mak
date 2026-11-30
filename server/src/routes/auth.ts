import { randomBytes } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { verifyPassword } from '../auth/password.js'
import { hashSessionToken } from '../http/auth-context.js'
import { ApiError, unauthorized } from '../http/errors.js'
import type { Role } from '../auth/permissions.js'
import type { RouteDeps } from './common.js'

const SESSION_LIFETIME_SECONDS = 12 * 60 * 60
const DUMMY_PASSWORD_HASH = `scrypt$32768$8$1$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`

interface UserRow {
  id: string
  name: string
  email: string
  role: Role
  patient_id: string | null
  doctor_id: string | null
  password_hash: string
  disabled_at: Date | null
}

const toUser = (row: UserRow) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  ...(row.patient_id ? { patientId: row.patient_id } : {}),
  ...(row.doctor_id ? { doctorId: row.doctor_id } : {}),
})

/** Session login and lifecycle endpoints. The database stores only a SHA-256 token digest. */
export async function authRoutes(app: FastifyInstance, { db, config }: RouteDeps): Promise<void> {
  app.post<{ Body: { email: string; password: string } }>('/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: {
      body: {
        type: 'object', required: ['email', 'password'], additionalProperties: false,
        properties: { email: { type: 'string', minLength: 3, maxLength: 320 }, password: { type: 'string', maxLength: 1024 } },
      },
    },
  }, async (request, reply) => {
    const email = request.body.email.trim().toLowerCase()
    const password = request.body.password
    await db.query('DELETE FROM sessions WHERE expires_at <= now()')
    const [row] = await db.query<UserRow>(
      `SELECT id, name, email, role, patient_id, doctor_id, password_hash, disabled_at
         FROM users WHERE email = $1`,
      [email],
    )
    const validPassword = await verifyPassword(password, row?.password_hash ?? DUMMY_PASSWORD_HASH)
    if (!row || row.disabled_at || !validPassword) {
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль.')
    }

    const token = randomBytes(32).toString('base64url')
    await db.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at)
       VALUES ($1, $2, now() + interval '12 hours')`,
      [row.id, hashSessionToken(token)],
    )
    reply.setCookie(config.sessionCookieName, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: config.sessionCookieSecure,
      maxAge: SESSION_LIFETIME_SECONDS,
    })
    return toUser(row)
  })

  app.post('/auth/logout', async (request, reply) => {
    const token = request.cookies[config.sessionCookieName]
    if (token && token.length <= 200) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashSessionToken(token)])
    reply.clearCookie(config.sessionCookieName, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: config.sessionCookieSecure,
    })
    return reply.status(204).send()
  })

  app.get('/auth/session', async (request) => {
    if (!request.user) throw unauthorized()
    return request.user
  })
}
