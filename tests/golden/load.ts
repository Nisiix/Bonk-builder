import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Carica tests/golden/<name>.json se esiste, altrimenti null.
 * I file golden vengono scritti solo da un'estrazione reale (npm run extract):
 * i test che li usano devono saltare, in modo visibile, quando mancano.
 */
export function loadGolden<T>(name: string): T | null {
  const p = join(__dirname, `${name}.json`)
  if (!existsSync(p)) return null
  return JSON.parse(readFileSync(p, 'utf8')) as T
}
