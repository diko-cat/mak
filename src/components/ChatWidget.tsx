import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { MessageCircle, SendHorizontal, X } from 'lucide-react'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

const GREETING = 'Здравствуйте! Я онлайн-помощник клиники. Подскажу по услугам, ценам, врачам и записи.'
const SUGGESTIONS = ['Сколько стоит приём кардиолога?', 'Кто принимает в субботу?', 'Как записаться на приём?']
/** Столько последних сообщений уходит на сервер: больше он не примет. */
const HISTORY_LIMIT = 20
const MAX_CHARS = 2000
/** В кабинетах пациента, врача и админа помощник не нужен. */
const HIDDEN_ON = ['/patient', '/doctor', '/admin']

async function errorText(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: { message?: string } }
    if (body.error?.message) return body.error.message
  } catch { /* ответ не JSON */ }
  return 'Онлайн-помощник сейчас недоступен. Позвоните, пожалуйста, в клинику.'
}

export function ChatWidget() {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])
  useEffect(() => { if (open) inputRef.current?.focus() }, [open])
  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [messages, error, open])

  if (HIDDEN_ON.some((prefix) => pathname.startsWith(prefix))) return null

  async function send(text: string) {
    const question = text.trim()
    if (!question || pending) return
    const history = [...messages, { role: 'user' as const, content: question }].slice(-HISTORY_LIMIT)
    while (history[0]?.role === 'assistant') history.shift()

    setMessages([...messages, { role: 'user', content: question }, { role: 'assistant', content: '' }])
    setInput('')
    setError('')
    setPending(true)
    const controller = new AbortController()
    abortRef.current = controller

    let answer = ''
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history }),
        signal: controller.signal,
      })
      if (!response.ok || !response.body) throw new Error(await errorText(response))
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        answer += decoder.decode(value, { stream: true })
        setMessages((current) => [...current.slice(0, -1), { role: 'assistant', content: answer }])
      }
    } catch (caught) {
      if (controller.signal.aborted) return
      setError(caught instanceof TypeError
        ? 'Нет связи с помощником. Проверьте интернет и попробуйте ещё раз.'
        : (caught as Error).message)
    } finally {
      // Пустой ответ не оставляем в истории: сервер требует непустые сообщения.
      if (!answer.trim()) setMessages((current) => current.at(-1)?.role === 'assistant' ? current.slice(0, -1) : current)
      setPending(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void send(input)
  }

  function onInputKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void send(input)
    }
  }

  return (
    <>
      {open && (
        <section
          className="chat-panel"
          role="dialog"
          aria-label="Онлайн-помощник клиники"
          onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false) }}
        >
          <header className="chat-panel__header">
            <span className="chat-panel__avatar" aria-hidden="true"><MessageCircle size={18} /></span>
            <div>
              <strong>Помощник клиники</strong>
              <span>Отвечает ИИ, обычно за пару секунд</span>
            </div>
            <button type="button" className="chat-panel__close" onClick={() => setOpen(false)} aria-label="Закрыть чат">
              <X size={18} />
            </button>
          </header>

          <div className="chat-panel__messages" ref={listRef} aria-live="polite">
            <p className="chat-bubble chat-bubble--assistant">{GREETING}</p>
            {messages.map((message, index) => (
              <p key={index} className={`chat-bubble chat-bubble--${message.role}`}>
                {message.content || <span className="chat-typing" aria-label="Помощник печатает"><i /><i /><i /></span>}
              </p>
            ))}
            {messages.length === 0 && (
              <div className="chat-suggestions">
                {SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion} type="button" className="filter-chip" onClick={() => void send(suggestion)}>{suggestion}</button>
                ))}
              </div>
            )}
            {error && <p className="chat-panel__error" role="alert">{error}</p>}
          </div>

          <form className="chat-panel__form" onSubmit={onSubmit}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onInputKey}
              placeholder="Напишите вопрос"
              aria-label="Ваш вопрос"
              rows={1}
              maxLength={MAX_CHARS}
            />
            <button type="submit" className="chat-panel__send" disabled={pending || !input.trim()} aria-label="Отправить">
              <SendHorizontal size={18} />
            </button>
          </form>
          <p className="chat-panel__note">Помощник не ставит диагнозы. Не пишите в чат личные данные. При угрозе жизни звоните 103.</p>
        </section>
      )}

      <button
        type="button"
        className="chat-fab"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? 'Закрыть чат' : 'Открыть чат с помощником'}
        aria-expanded={open}
      >
        {open ? <X size={24} /> : <MessageCircle size={24} />}
      </button>
    </>
  )
}
