export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/** Отдаёт ответ помощника кусками текста по мере генерации. В тестах подменяется. */
export type ChatStreamer = (system: string, messages: ChatTurn[], signal: AbortSignal) => AsyncIterable<string>

export interface ChatProvider {
  /** Адрес OpenAI-совместимого API без `/chat/completions`. */
  baseUrl: string
  apiKey: string
  model: string
}

/**
 * Любой сервис с OpenAI-совместимым `/chat/completions`: Gemini (бесплатный тариф), Groq, OpenRouter, локальная Ollama.
 * Ответ приходит потоком SSE: строки `data: {...}` и в конце `data: [DONE]`.
 */
export function openAiCompatibleStreamer({ baseUrl, apiKey, model }: ChatProvider): ChatStreamer {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`

  return async function* streamReply(system, messages, signal) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        stream: true,
        max_tokens: 2048,
        messages: [{ role: 'system', content: system }, ...messages],
      }),
      signal,
    })
    if (!response.ok || !response.body) {
      throw new Error(`Сервис ИИ ответил ${response.status}: ${(await response.text()).slice(0, 300)}`)
    }

    const decoder = new TextDecoder()
    let buffer = ''
    let finishReason: string | null = null
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const data = line.trim()
        if (!data.startsWith('data:')) continue
        const payload = data.slice(5).trim()
        if (payload === '[DONE]') break
        const choice = (JSON.parse(payload) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[] }).choices?.[0]
        if (choice?.delta?.content) yield choice.delta.content
        if (choice?.finish_reason) finishReason = choice.finish_reason
      }
    }
    // Модель остановилась не сама (лимит длины, фильтр): ответ неполный, маршрут сообщит об этом посетителю.
    if (finishReason && finishReason !== 'stop') throw new Error(`Ответ ИИ оборван: ${finishReason}`)
  }
}
