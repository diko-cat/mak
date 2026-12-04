import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { buildApp } from '../src/application.js'
import type { ChatStreamer, ChatTurn } from '../src/chat/streamer.js'
import { createTestContext, type TestContext } from './helpers.js'

const ask = (messages: ChatTurn[]) => ({ method: 'POST' as const, url: '/api/chat', payload: { messages } })

describe('онлайн-помощник', () => {
  let ctx: TestContext
  let lastSystem = ''
  let lastMessages: ChatTurn[] = []

  const fake: ChatStreamer = async function* (system, messages) {
    lastSystem = system
    lastMessages = messages
    yield 'Здравствуйте! '
    yield 'Чем помочь?'
  }

  before(async () => { ctx = await createTestContext() })
  after(async () => { await ctx.close() })

  test('без ключа сервиса ИИ чат отвечает 503', async () => {
    const response = await ctx.app.inject(ask([{ role: 'user', content: 'Привет' }]))
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'CHAT_UNAVAILABLE')
  })

  test('ответ приходит текстом, в промпте сведения о клинике из базы', async () => {
    const app = await buildApp({ config: ctx.config, db: ctx.db, chat: fake })
    try {
      const response = await app.inject(ask([{ role: 'user', content: '  Сколько стоит приём?  ' }]))
      assert.equal(response.statusCode, 200)
      assert.match(response.headers['content-type'] as string, /^text\/plain/)
      assert.equal(response.body, 'Здравствуйте! Чем помочь?')
      assert.deepEqual(lastMessages, [{ role: 'user', content: 'Сколько стоит приём?' }])
      const [clinic] = await ctx.db.query<{ name: string; phone: string }>('SELECT name, phone FROM clinic LIMIT 1')
      assert.ok(lastSystem.includes(clinic.name))
      assert.ok(lastSystem.includes(clinic.phone))
    } finally {
      await app.close()
    }
  })

  test('неверная история отклоняется', async () => {
    const app = await buildApp({ config: ctx.config, db: ctx.db, chat: fake })
    try {
      const lastIsAssistant = await app.inject(ask([{ role: 'user', content: 'Привет' }, { role: 'assistant', content: 'Здравствуйте' }]))
      assert.equal(lastIsAssistant.statusCode, 400)
      const tooLong = await app.inject(ask([{ role: 'user', content: 'а'.repeat(2001) }]))
      assert.equal(tooLong.statusCode, 400)
      const empty = await app.inject(ask([]))
      assert.equal(empty.statusCode, 400)
    } finally {
      await app.close()
    }
  })

  test('сбой сервиса ИИ до ответа — понятная ошибка 503', async () => {
    const broken: ChatStreamer = async function* () { throw new Error('overloaded') }
    const app = await buildApp({ config: ctx.config, db: ctx.db, chat: broken })
    try {
      const response = await app.inject(ask([{ role: 'user', content: 'Привет' }]))
      assert.equal(response.statusCode, 503)
    } finally {
      await app.close()
    }
  })
})

describe('OpenAI-совместимый сервис ИИ', () => {
  test('поток SSE собирается в текст, ключ и модель уходят в запрос', async () => {
    const { createServer } = await import('node:http')
    const { openAiCompatibleStreamer } = await import('../src/chat/streamer.js')
    let seen: { auth?: string; path?: string; body?: { model: string; stream: boolean; messages: ChatTurn[] } } = {}
    const server = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => { raw += chunk })
      req.on('end', () => {
        seen = { auth: req.headers.authorization, path: req.url, body: JSON.parse(raw) }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        // Событие разрезано посередине: разбор должен склеить куски.
        res.write('data: {"choices":[{"delta":{"content":"При"}}]}\n\ndata: {"choices":[{"del')
        res.write('ta":{"content":"вет"}}]}\n\ndata: {"choices":[{"delta":{}}]}\n\ndata: [DONE]\n\n')
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const stream = openAiCompatibleStreamer({ baseUrl: `http://127.0.0.1:${port}/v1/`, apiKey: 'test-key', model: 'test-model' })
      let text = ''
      for await (const part of stream('Правила', [{ role: 'user', content: 'Привет' }], new AbortController().signal)) text += part
      assert.equal(text, 'Привет')
      assert.equal(seen.path, '/v1/chat/completions')
      assert.equal(seen.auth, 'Bearer test-key')
      assert.equal(seen.body?.model, 'test-model')
      assert.equal(seen.body?.stream, true)
      assert.deepEqual(seen.body?.messages[0], { role: 'system', content: 'Правила' })
    } finally {
      server.close()
    }
  })

  test('ответ, оборванный лимитом или фильтром, считается ошибкой', async () => {
    const { createServer } = await import('node:http')
    const { openAiCompatibleStreamer } = await import('../src/chat/streamer.js')
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end([
        'data: {"choices":[{"delta":{"content":"В субботу"}}]}',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}',
        'data: [DONE]',
      ].join('\n\n') + '\n\n')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as { port: number }
      const stream = openAiCompatibleStreamer({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'k', model: 'm' })
      const parts: string[] = []
      await assert.rejects(async () => {
        for await (const part of stream('Правила', [{ role: 'user', content: 'Привет' }], new AbortController().signal)) parts.push(part)
      }, /length/)
      assert.deepEqual(parts, ['В субботу'])
    } finally {
      server.close()
    }
  })
})
