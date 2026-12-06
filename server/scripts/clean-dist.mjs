import { rmSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outputDirectory = resolve(serverDirectory, 'dist')

if (!outputDirectory.startsWith(`${serverDirectory}${sep}`)) {
  throw new Error('Отказ очистить папку вне server/.')
}

rmSync(outputDirectory, { recursive: true, force: true })
