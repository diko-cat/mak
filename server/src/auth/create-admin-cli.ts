import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { loadConfig } from '../config.js'
import { createDb } from '../db/client.js'
import { hashPassword } from './password.js'

async function prompt(label: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY) throw new Error('Для ввода недостающих значений запустите команду в терминале или задайте ADMIN_NAME, ADMIN_EMAIL и ADMIN_PASSWORD.')
  const terminal = createInterface({ input: stdin, output: stdout })
  try {
    return (await terminal.question(label)).trim()
  } finally {
    terminal.close()
  }
}

async function promptSecret(label: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('Задайте ADMIN_PASSWORD в окружении или запустите команду в интерактивном терминале.')
  }
  stdout.write(label)
  stdin.setRawMode(true)
  stdin.resume()
  return new Promise((resolve, reject) => {
    let value = ''
    const cleanup = () => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      stdout.write('\n')
    }
    const onData = (buffer: Buffer) => {
      for (const character of buffer.toString('utf8')) {
        if (character === '\u0003') {
          cleanup()
          reject(new Error('Ввод отменён.'))
          return
        }
        if (character === '\r' || character === '\n') {
          cleanup()
          resolve(value)
          return
        }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1)
        else if (character >= ' ') value += character
      }
    }
    stdin.on('data', onData)
  })
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') throw new Error('Команда создания администратора предназначена только для NODE_ENV=production.')
  const config = loadConfig()
  const name = (process.env.ADMIN_NAME ?? await prompt('Имя администратора: ')).trim()
  const email = (process.env.ADMIN_EMAIL ?? await prompt('Email администратора: ')).trim().toLowerCase()
  const password = process.env.ADMIN_PASSWORD ?? await promptSecret('Пароль администратора (ввод скрыт): ')
  if (name.length < 2) throw new Error('ADMIN_NAME должен содержать минимум два символа.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Введите корректный ADMIN_EMAIL.')
  if (password.length < 12) throw new Error('ADMIN_PASSWORD должен содержать минимум 12 символов.')

  const db = await createDb(config.databaseUrl)
  try {
    const [existing] = await db.query('SELECT id FROM users WHERE email = $1', [email])
    if (existing) throw new Error('Пользователь с таким email уже существует.')
    const passwordHash = await hashPassword(password)
    await db.query("INSERT INTO users (name, email, role, password_hash) VALUES ($1, $2, 'admin', $3)", [name, email, passwordHash])
    stdout.write(`Администратор ${email} создан.\n`)
  } finally {
    await db.close()
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Неизвестная ошибка.'
  console.error(`Не удалось создать администратора: ${message}`)
  process.exitCode = 1
})
