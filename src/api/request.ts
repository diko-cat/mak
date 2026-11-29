import { ApiError } from '../types'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export async function request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('Не удалось связаться с сервером. Проверьте подключение и попробуйте ещё раз.', 'NETWORK_ERROR')
  }

  if (response.status === 204) {
    if (!response.ok) throw new ApiError(`Ошибка сервера (${response.status}).`, 'API_ERROR')
    return undefined as T
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    if (!response.ok) throw new ApiError(`Ошибка сервера (${response.status}).`, 'API_ERROR')
    throw new ApiError('Сервер вернул некорректный ответ.', 'INVALID_RESPONSE')
  }

  if (!response.ok) {
    const error = typeof payload === 'object' && payload !== null
      ? (payload as { error?: { code?: unknown; message?: unknown } }).error
      : undefined
    const code = typeof error?.code === 'string' ? error.code : 'API_ERROR'
    const message = typeof error?.message === 'string' ? error.message : `Ошибка сервера (${response.status}).`
    throw new ApiError(message, code)
  }

  return payload as T
}
