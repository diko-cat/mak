import app from '../src/app.js'

type InjectOptions = NonNullable<Parameters<typeof app.inject>[0]>
type InjectedResponse = {
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  payload: string
}

/**
 * Vercel's standard Web Handler keeps Fastify off its automatic listener
 * adapter. The rewrite places the original API path in `__path`.
 */
async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const routePath = url.searchParams.get('__path') ?? ''
  url.searchParams.delete('__path')

  const apiPath = routePath ? `/api/${routePath.replace(/^\/+/, '')}` : '/api'
  const query = url.searchParams.toString()
  const headers = Object.fromEntries(request.headers.entries())
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null
  const payload = hasBody ? Buffer.from(await request.arrayBuffer()) : undefined

  const result = (await app.inject({
    method: request.method as InjectOptions['method'],
    url: query ? `${apiPath}?${query}` : apiPath,
    headers,
    payload,
  })) as unknown as InjectedResponse

  const responseHeaders = new Headers()
  for (const [name, value] of Object.entries(result.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) responseHeaders.append(name, String(item))
    } else {
      responseHeaders.set(name, String(value))
    }
  }

  const emptyResponse = [204, 205, 304].includes(result.statusCode)
  return new Response(emptyResponse ? null : result.payload, {
    status: result.statusCode,
    headers: responseHeaders,
  })
}

export default { fetch: handle }
