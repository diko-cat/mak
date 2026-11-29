import type { FastifyError, FastifyInstance } from 'fastify'

/**
 * Ошибка API. Клиент получает `{ "error": { "code", "message", "details"? } }` с HTTP-статусом.
 * `message` — по-русски, его можно показывать пользователю как есть; `code` — для логики клиента.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, code = 'VALIDATION_ERROR', details?: unknown) => new ApiError(400, code, message, details)
export const unauthorized = (message = 'Войдите в аккаунт, чтобы продолжить.') => new ApiError(401, 'UNAUTHORIZED', message)
export const forbidden = (message = 'Недостаточно прав для этого действия.') => new ApiError(403, 'FORBIDDEN', message)
export const notFound = (code: string, message: string) => new ApiError(404, code, message)
export const conflict = (code: string, message: string) => new ApiError(409, code, message)

export interface ErrorBody {
  error: { code: string; message: string; details?: unknown }
}

const body = (code: string, message: string, details?: unknown): ErrorBody => ({ error: details === undefined ? { code, message } : { code, message, details } })

/** Ошибки PostgreSQL, которые означают ошибку запроса, а не сбой сервера. */
function fromPostgres(error: { code?: string; constraint?: string }): ApiError | null {
  switch (error.code) {
    case '23P01': // exclusion_violation
      if (error.constraint === 'appointments_patient_overlap') {
        return conflict('PATIENT_APPOINTMENT_CONFLICT', 'У пациента уже есть другая запись на это время.')
      }
      return conflict('SLOT_TAKEN', 'Это время уже занято. Выберите другой слот.')
    case '23505': // unique_violation
      return conflict('ALREADY_EXISTS', 'Такая запись уже существует.')
    case '23503': // foreign_key_violation
      return conflict('REFERENCE_CONFLICT', 'Связанные данные не найдены или ещё используются.')
    case '23514': // check_violation
    case '22P02': // invalid_text_representation (например, не uuid)
    case '22007': // invalid_datetime_format
    case '22008': // datetime_field_overflow
      return badRequest('Проверьте введённые данные.')
    default:
      return null
  }
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((_request, reply) => {
    void reply.status(404).send(body('NOT_FOUND', 'Такого адреса API нет.'))
  })

  app.setErrorHandler((error: FastifyError & { constraint?: string }, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.status).send(body(error.code, error.message, error.details))
    }
    if (error.validation) {
      const details = error.validation.map((issue) => ({ path: issue.instancePath || issue.params?.missingProperty || '', message: issue.message }))
      return reply.status(400).send(body('VALIDATION_ERROR', 'Проверьте введённые данные.', details))
    }
    if (error.statusCode === 429) {
      return reply.status(429).send(body('RATE_LIMITED', 'Слишком много запросов. Попробуйте чуть позже.'))
    }
    const mapped = fromPostgres(error)
    if (mapped) return reply.status(mapped.status).send(body(mapped.code, mapped.message))
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      // Ошибки разбора запроса Fastify (неверный JSON, тип содержимого, размер тела).
      return reply.status(error.statusCode).send(body('BAD_REQUEST', 'Некорректный запрос.'))
    }
    // Логируем только код и стек: без тела запроса, cookie и медицинских данных.
    request.log.error({ err: { message: error.message, code: error.code, stack: error.stack } }, 'Необработанная ошибка')
    return reply.status(500).send(body('INTERNAL_ERROR', 'Не удалось выполнить запрос. Попробуйте позже.'))
  })
}
