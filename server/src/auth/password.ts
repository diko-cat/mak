import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/**
 * Хеш пароля: scrypt (встроен в Node, без нативных зависимостей) с солью на каждый пароль.
 * Формат `scrypt$N$r$p$<соль base64url>$<хеш base64url>` хранит параметры вместе с хешем,
 * поэтому их можно усилить позже без потери старых паролей.
 * Владелец модуля — авторизация (Человек 2); сид разработки использует его, чтобы не хранить пароли открытым текстом.
 */
const PARAMS = { N: 2 ** 15, r: 8, p: 1 } as const
const KEY_LENGTH = 64
const MAX_MEMORY = 128 * PARAMS.N * PARAMS.r * 2

const scrypt = (password: string, salt: Buffer, keyLength: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)))
  })

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { ...PARAMS, maxmem: MAX_MEMORY })
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, saltText, keyText] = stored.split('$')
  if (scheme !== 'scrypt' || !saltText || !keyText) return false
  const N = Number(n)
  const options = { N, r: Number(r), p: Number(p), maxmem: 128 * N * Number(r) * 2 }
  const expected = Buffer.from(keyText, 'base64url')
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltText, 'base64url'), expected.length, options)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
